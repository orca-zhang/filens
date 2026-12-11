//! Native binary WPS (.wps) MS-OFFCRYPTO §2.3.6 RC4 v1.1 decryption and
//! WPS Presentation (.dps) Current User header-token normalization.
//!
//! All crypto buffers (keys, verifiers, RC4 S-box, decrypted streams) are
//! wrapped in `Zeroizing` so sensitive material is cleared on drop.

use std::io::{Cursor, Read, Seek, SeekFrom, Write};
use zeroize::{Zeroize, Zeroizing};

const WORD_FIB_IDENT: u16 = 0xa5ec;
const WORD_FLAG_ENCRYPTED: u16 = 0x0100;
const WORD_FLAG_WHICH_TBL_STM: u16 = 0x0200;
const WORD_FLAG_OBFUSCATION: u16 = 0x8000;
const WORD_FIB_UNENCRYPTED_PREFIX: usize = 68;
const RC4_BLOCK_SIZE: usize = 512;

const PPT_CURRENT_USER_UNENCRYPTED_TOKEN: u32 = 0xe391_c05f;
const PPT_CURRENT_USER_ENCRYPTED_TOKEN: u32 = 0xf3d1_c4df;
const PPT_REC_CURRENT_USER_ATOM: u16 = 0x0ff6;
const PPT_REC_USER_EDIT_ATOM: u16 = 0x0ff5;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum WpsRc4Error {
    WrongPassword,
    Damaged,
}

/// Returns true when the CFB buffer is a binary Word/WPS document encrypted
/// with MS-OFFCRYPTO §2.3.6 RC4 v1.1 (Office 97–2000 40-bit MD5 RC4).
pub(crate) fn is_wps_rc4_v1(bytes: &[u8]) -> bool {
    parse_wps_rc4_v1_header(bytes).is_ok()
}

struct WpsRc4V1Header {
    table_stream: &'static str,
    header_len: usize,
    salt: [u8; 16],
    encrypted_verifier: [u8; 16],
    encrypted_verifier_hash: [u8; 16],
}

fn parse_wps_rc4_v1_header(bytes: &[u8]) -> Result<WpsRc4V1Header, WpsRc4Error> {
    let mut file = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|_| WpsRc4Error::Damaged)?;
    let mut wd = file
        .open_stream("/WordDocument")
        .map_err(|_| WpsRc4Error::Damaged)?;
    let mut fib = [0u8; 68];
    wd.read_exact(&mut fib).map_err(|_| WpsRc4Error::Damaged)?;
    drop(wd);

    let ident = u16::from_le_bytes([fib[0], fib[1]]);
    let flags = u16::from_le_bytes([fib[10], fib[11]]);
    let l_key = u32::from_le_bytes([fib[14], fib[15], fib[16], fib[17]]) as usize;
    if ident != WORD_FIB_IDENT
        || (flags & WORD_FLAG_ENCRYPTED) == 0
        || (flags & WORD_FLAG_OBFUSCATION) != 0
        || l_key < 52
    {
        return Err(WpsRc4Error::Damaged);
    }

    let table_stream = if (flags & WORD_FLAG_WHICH_TBL_STM) != 0 {
        "/1Table"
    } else {
        "/0Table"
    };
    let mut tbl = file
        .open_stream(table_stream)
        .map_err(|_| WpsRc4Error::Damaged)?;
    let mut hdr = [0u8; 52];
    tbl.read_exact(&mut hdr).map_err(|_| WpsRc4Error::Damaged)?;
    let v_major = u16::from_le_bytes([hdr[0], hdr[1]]);
    let v_minor = u16::from_le_bytes([hdr[2], hdr[3]]);
    if v_major != 1 || v_minor != 1 {
        return Err(WpsRc4Error::Damaged);
    }

    let mut salt = [0u8; 16];
    let mut encrypted_verifier = [0u8; 16];
    let mut encrypted_verifier_hash = [0u8; 16];
    salt.copy_from_slice(&hdr[4..20]);
    encrypted_verifier.copy_from_slice(&hdr[20..36]);
    encrypted_verifier_hash.copy_from_slice(&hdr[36..52]);
    Ok(WpsRc4V1Header {
        table_stream,
        header_len: l_key,
        salt,
        encrypted_verifier,
        encrypted_verifier_hash,
    })
}

/// Decrypts a native binary `.wps` / Office 97–2000 `.doc` encrypted with
/// MS-OFFCRYPTO §2.3.6 Binary Document RC4 v1.1, returning a decrypted OLE2 CFB.
pub(crate) fn decrypt_wps_rc4_v1(
    bytes: &[u8],
    password: &str,
) -> Result<Zeroizing<Vec<u8>>, WpsRc4Error> {
    let header = parse_wps_rc4_v1_header(bytes)?;

    // MS-OFFCRYPTO §2.3.6.2 key derivation (40-bit MD5)
    let mut pw_utf16 = Zeroizing::new(Vec::with_capacity(password.len() * 2));
    for unit in password.encode_utf16() {
        pw_utf16.extend_from_slice(&unit.to_le_bytes());
    }
    let h0 = Zeroizing::new(md5(&pw_utf16));
    let mut repeated = Zeroizing::new(Vec::with_capacity((5 + 16) * 16));
    for _ in 0..16 {
        repeated.extend_from_slice(&h0[..5]);
        repeated.extend_from_slice(&header.salt);
    }
    let h1 = Zeroizing::new(md5(&repeated));
    let base_key: [u8; 5] = [h1[0], h1[1], h1[2], h1[3], h1[4]];

    // Verify password using block 0
    let mut verifier_block = Zeroizing::new([0u8; 32]);
    verifier_block[..16].copy_from_slice(&header.encrypted_verifier);
    verifier_block[16..].copy_from_slice(&header.encrypted_verifier_hash);
    let key0 = Zeroizing::new(derive_block_key_v1(&base_key, 0));
    rc4_apply(&key0[..], &mut verifier_block[..]);
    let expected_hash = Zeroizing::new(md5(&verifier_block[..16]));
    if expected_hash[..] != verifier_block[16..] {
        return Err(WpsRc4Error::WrongPassword);
    }

    // Decrypt streams in an in-memory copy of the CFB container
    let mut out_bytes = Zeroizing::new(bytes.to_vec());
    {
        let mut cfb = cfb::CompoundFile::open(Cursor::new(out_bytes.as_mut_slice()))
            .map_err(|_| WpsRc4Error::Damaged)?;

        // 1. WordDocument: preserve bytes 0..68, clear fEncrypted, decrypt 68..len
        decrypt_cfb_stream(&mut cfb, "/WordDocument", &base_key, WORD_FIB_UNENCRYPTED_PREFIX, true)?;
        // 2. 0Table / 1Table: skip encryption header 0..lKey
        decrypt_cfb_stream(&mut cfb, header.table_stream, &base_key, header.header_len, false)?;
        // 3. Data stream (optional)
        if cfb.is_stream("/Data") {
            decrypt_cfb_stream(&mut cfb, "/Data", &base_key, 0, false)?;
        }
        cfb.flush().map_err(|_| WpsRc4Error::Damaged)?;
    }

    Ok(out_bytes)
}

fn decrypt_cfb_stream(
    cfb: &mut cfb::CompoundFile<Cursor<&mut [u8]>>,
    stream_name: &str,
    base_key: &[u8; 5],
    preserve_prefix: usize,
    clear_fib_encrypted_flag: bool,
) -> Result<(), WpsRc4Error> {
    let mut data = Zeroizing::new(Vec::new());
    {
        let mut stream = cfb
            .open_stream(stream_name)
            .map_err(|_| WpsRc4Error::Damaged)?;
        stream
            .read_to_end(&mut data)
            .map_err(|_| WpsRc4Error::Damaged)?;
    }
    if data.is_empty() {
        return Ok(());
    }
    let prefix_len = preserve_prefix.min(data.len());
    let saved_prefix = Zeroizing::new(data[..prefix_len].to_vec());

    for (block_idx, chunk) in data.chunks_mut(RC4_BLOCK_SIZE).enumerate() {
        let key = Zeroizing::new(derive_block_key_v1(base_key, block_idx as u32));
        rc4_apply(&key[..], chunk);
    }

    data[..prefix_len].copy_from_slice(&saved_prefix);
    if clear_fib_encrypted_flag && data.len() >= 12 {
        let flags = u16::from_le_bytes([data[10], data[11]]) & !WORD_FLAG_ENCRYPTED;
        let updated = flags.to_le_bytes();
        data[10] = updated[0];
        data[11] = updated[1];
    }

    let mut stream = cfb
        .open_stream(stream_name)
        .map_err(|_| WpsRc4Error::Damaged)?;
    stream
        .seek(SeekFrom::Start(0))
        .map_err(|_| WpsRc4Error::Damaged)?;
    stream
        .write_all(&data)
        .map_err(|_| WpsRc4Error::Damaged)?;
    Ok(())
}

/// WPS Presentation (`.dps`) writes standard RC4 CryptoAPI 128-bit encryption
/// (`UserEditAtom.encryptSessionPersistIdRef != 0` + `CryptSession10Container`),
/// but leaves `/Current User`'s `headerToken` as `0xE391C05F` instead of the
/// PowerPoint encrypted token `0xF3D1C4DF`. Patching that 4-byte token in memory
/// lets `msoffice_crypto` classify and decrypt `.dps` cleanly.
pub(crate) fn normalize_wps_dps_header_token(bytes: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let mut cfb = cfb::CompoundFile::open(Cursor::new(bytes)).ok()?;
    if !cfb.is_stream("/Current User") || !cfb.is_stream("/PowerPoint Document") {
        return None;
    }

    let mut cu = Vec::new();
    cfb.open_stream("/Current User").ok()?.read_to_end(&mut cu).ok()?;
    if cu.len() < 20 {
        return None;
    }
    let cu_type = u16::from_le_bytes([cu[2], cu[3]]);
    let header_token = u32::from_le_bytes([cu[12], cu[13], cu[14], cu[15]]);
    let offset_to_edit = u32::from_le_bytes([cu[16], cu[17], cu[18], cu[19]]) as usize;
    if cu_type != PPT_REC_CURRENT_USER_ATOM || header_token != PPT_CURRENT_USER_UNENCRYPTED_TOKEN {
        return None;
    }

    let mut ppt = Vec::new();
    cfb.open_stream("/PowerPoint Document")
        .ok()?
        .read_to_end(&mut ppt)
        .ok()?;
    if offset_to_edit + 40 > ppt.len() {
        return None;
    }
    let ue_type = u16::from_le_bytes([ppt[offset_to_edit + 2], ppt[offset_to_edit + 3]]);
    let ue_len = u32::from_le_bytes([
        ppt[offset_to_edit + 4],
        ppt[offset_to_edit + 5],
        ppt[offset_to_edit + 6],
        ppt[offset_to_edit + 7],
    ]);
    if ue_type != PPT_REC_USER_EDIT_ATOM || ue_len < 32 {
        return None;
    }
    let encrypt_session_persist_id = u32::from_le_bytes([
        ppt[offset_to_edit + 36],
        ppt[offset_to_edit + 37],
        ppt[offset_to_edit + 38],
        ppt[offset_to_edit + 39],
    ]);
    if encrypt_session_persist_id == 0 {
        return None;
    }

    // Patch headerToken -> 0xF3D1C4DF in an in-memory copy
    let mut patched = Zeroizing::new(bytes.to_vec());
    {
        let mut out_cfb = cfb::CompoundFile::open(Cursor::new(patched.as_mut_slice())).ok()?;
        let mut cu_stream = out_cfb.open_stream("/Current User").ok()?;
        cu_stream.seek(SeekFrom::Start(12)).ok()?;
        cu_stream
            .write_all(&PPT_CURRENT_USER_ENCRYPTED_TOKEN.to_le_bytes())
            .ok()?;
        out_cfb.flush().ok()?;
    }
    Some(patched)
}

fn derive_block_key_v1(base_key: &[u8; 5], block_num: u32) -> [u8; 16] {
    let mut input = Zeroizing::new([0u8; 9]);
    input[..5].copy_from_slice(base_key);
    input[5..9].copy_from_slice(&block_num.to_le_bytes());
    md5(&input[..])
}

fn rc4_apply(key: &[u8], data: &mut [u8]) {
    let mut s = [0u8; 256];
    for (i, slot) in s.iter_mut().enumerate() {
        *slot = i as u8;
    }
    let mut j: u8 = 0;
    for i in 0..256 {
        j = j.wrapping_add(s[i]).wrapping_add(key[i % key.len()]);
        s.swap(i, j as usize);
    }
    let (mut i, mut j): (u8, u8) = (0, 0);
    for byte in data.iter_mut() {
        i = i.wrapping_add(1);
        j = j.wrapping_add(s[i as usize]);
        s.swap(i as usize, j as usize);
        let k = s[s[i as usize].wrapping_add(s[j as usize]) as usize];
        *byte ^= k;
    }
    s.zeroize();
}

/// Pure-Rust RFC 1321 MD5 (used solely for legacy MS-OFFCRYPTO §2.3.6 RC4 v1.1).
fn md5(input: &[u8]) -> [u8; 16] {
    const SHIFTS: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76a_a478, 0xe8c7_b756, 0x2420_70db, 0xc1bd_ceee,
        0xf57c_0faf, 0x4787_c62a, 0xa830_4613, 0xfd46_9501,
        0x6980_98d8, 0x8b44_f7af, 0xffff_5bb1, 0x895c_d7be,
        0x6b90_1122, 0xfd98_7193, 0xa679_438e, 0x49b4_0821,
        0xf61e_2562, 0xc040_b340, 0x265e_5a51, 0xe9b6_c7aa,
        0xd62f_105d, 0x0244_1453, 0xd8a1_e681, 0xe7d3_fbc8,
        0x21e1_cde6, 0xc337_07d6, 0xf4d5_0d87, 0x455a_14ed,
        0xa9e3_e905, 0xfcef_a3f8, 0x676f_02d9, 0x8d2a_4c8a,
        0xfffa_3942, 0x8771_f681, 0x6d9d_6122, 0xfde5_380c,
        0xa4be_ea44, 0x4bde_cfa9, 0xf6bb_4b60, 0xbebf_bc70,
        0x289b_7ec6, 0xeaa1_27fa, 0xd4ef_3085, 0x0488_1d05,
        0xd9d4_d039, 0xe6db_99e5, 0x1fa2_7cf8, 0xc4ac_5665,
        0xf429_2244, 0x432a_ff97, 0xab94_23a7, 0xfc93_a039,
        0x655b_59c3, 0x8f0c_cc92, 0xffef_f47d, 0x8584_5dd1,
        0x6fa8_7e4f, 0xfe2c_e6e0, 0xa301_4314, 0x4e08_11a1,
        0xf753_7e82, 0xbd3a_f235, 0x2ad7_d2bb, 0xeb86_d391,
    ];

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let pad_len = (56usize.wrapping_sub((input.len() + 1) % 64)) % 64;
    let mut msg = Zeroizing::new(Vec::with_capacity(input.len() + 1 + pad_len + 8));
    msg.extend_from_slice(input);
    msg.push(0x80);
    let new_len = msg.len() + pad_len;
    msg.resize(new_len, 0);
    msg.extend_from_slice(&bit_len.to_le_bytes());

    let (mut a0, mut b0, mut c0, mut d0) = (
        0x6745_2301u32,
        0xefcd_ab89u32,
        0x98ba_dcfeu32,
        0x1032_5476u32,
    );

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, word) in m.iter_mut().enumerate() {
            let off = i * 4;
            *word = u32::from_le_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let temp = d;
            d = c;
            c = b;
            b = b.wrapping_add(
                a.wrapping_add(f)
                    .wrapping_add(K[i])
                    .wrapping_add(m[g])
                    .rotate_left(SHIFTS[i]),
            );
            a = temp;
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut digest = [0u8; 16];
    digest[0..4].copy_from_slice(&a0.to_le_bytes());
    digest[4..8].copy_from_slice(&b0.to_le_bytes());
    digest[8..12].copy_from_slice(&c0.to_le_bytes());
    digest[12..16].copy_from_slice(&d0.to_le_bytes());
    digest
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_matches_rfc1321_vectors() {
        assert_eq!(
            md5(b""),
            [
                0xd4, 0x1d, 0x8c, 0xd9, 0x8f, 0x00, 0xb2, 0x04,
                0xe9, 0x80, 0x09, 0x98, 0xec, 0xf8, 0x42, 0x7e
            ]
        );
        assert_eq!(
            md5(b"abc"),
            [
                0x90, 0x01, 0x50, 0x98, 0x3c, 0xd2, 0x4f, 0xb0,
                0xd6, 0x96, 0x3f, 0x7d, 0x28, 0xe1, 0x7f, 0x72
            ]
        );
    }

    #[test]
    fn decrypts_real_wps_rc4_v1_fixture() {
        let fixture = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/converter-client/test/fixtures/password/wps-native/real-encrypted.wps"
        );
        let bytes = std::fs::read(fixture).expect("read real-encrypted.wps");
        assert!(is_wps_rc4_v1(&bytes));
        assert_eq!(decrypt_wps_rc4_v1(&bytes, "wrong"), Err(WpsRc4Error::WrongPassword));

        let decrypted = decrypt_wps_rc4_v1(&bytes, "wps-pass-2026").expect("decrypt real-encrypted.wps");
        assert!(!is_wps_rc4_v1(&decrypted));
        let mut cfb = cfb::CompoundFile::open(Cursor::new(decrypted.as_slice())).expect("open decrypted CFB");
        let mut wd = Vec::new();
        cfb.open_stream("/WordDocument").unwrap().read_to_end(&mut wd).unwrap();
        let needle: Vec<u8> = "FiLens real WPS encrypted test 2026 中文内容"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert!(wd.windows(needle.len()).any(|w| w == needle.as_slice()));
    }

    #[test]
    fn normalizes_real_dps_current_user_header_token() {
        let fixture = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/converter-client/test/fixtures/password/wps-native/real-encrypted.dps"
        );
        let bytes = std::fs::read(fixture).expect("read real-encrypted.dps");
        let patched = normalize_wps_dps_header_token(&bytes).expect("normalize real-encrypted.dps");
        let mut cfb = cfb::CompoundFile::open(Cursor::new(patched.as_slice())).expect("open patched CFB");
        let mut cu = Vec::new();
        cfb.open_stream("/Current User").unwrap().read_to_end(&mut cu).unwrap();
        let token = u32::from_le_bytes([cu[12], cu[13], cu[14], cu[15]]);
        assert_eq!(token, PPT_CURRENT_USER_ENCRYPTED_TOKEN);
    }
}
