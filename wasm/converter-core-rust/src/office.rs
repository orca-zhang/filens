//! Office decryption belongs to the shared WASM core, including legacy formats.
use super::*;
#[path = "wps_binary_crypto.rs"]
mod wps_binary_crypto;
#[cfg(feature = "office-crypto")]
use msoffice_crypto::{Error, IntegrityPolicy, decrypt_binary_office, decrypt_ooxml_to};
use msoffice_crypto::{Family, classify_from};

pub(super) fn convert_encrypted(request: &mut Request) -> Option<Result<(), ConvertError>> {
    decrypt(request).map(|result| {
        let (decrypted, envelope) = result?;
        if envelope {
            normalize_package_reader(
                std::io::Cursor::new(&decrypted),
                &request.output,
                &request.target,
            )
        } else if is_word_binary_source(&request.source) {
            convert_word_binary_bytes(&decrypted, &request.output)
        } else if is_biff_source(&request.source) {
            convert_biff_bytes(&decrypted, &request.output)
        } else {
            convert_ppt_binary_bytes(&decrypted, &request.output)
        }
    })
}

fn decrypt(request: &mut Request) -> Option<Result<(Zeroizing<Vec<u8>>, bool), ConvertError>> {
    let password = std::mem::take(&mut request.password);
    if !(is_openxml_source(&request.source)
        || is_word_binary_source(&request.source)
        || is_biff_source(&request.source)
        || is_ppt_binary_source(&request.source))
    {
        return None;
    }
    let mut header = [0; 8];
    let mut input = File::open(&request.input).ok()?;
    input.read_exact(&mut header).ok()?;
    if header != [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] {
        return None;
    }
    if input.metadata().ok()?.len() > MAX_PACKAGE_BYTES {
        return Some(Err(parse_error(
            "Encrypted document exceeds the 256 MiB limit.".into(),
        )));
    }
    let mut class = classify_from(&mut input);
    #[allow(unused_variables, unused_assignments)]
    let mut normalized_dps: Option<Zeroizing<Vec<u8>>> = None;
    let mut wps_rc4_v1_bytes: Option<Zeroizing<Vec<u8>>> = None;
    if !class.is_encrypted() && is_word_binary_source(&request.source) {
        if let Ok(raw) = fs::read(&request.input) {
            if wps_binary_crypto::is_wps_rc4_v1(&raw) {
                wps_rc4_v1_bytes = Some(Zeroizing::new(raw));
            }
        }
    } else if !class.is_encrypted() && is_ppt_binary_source(&request.source) {
        if let Ok(raw) = fs::read(&request.input) {
            if let Some(patched) = wps_binary_crypto::normalize_wps_dps_header_token(&raw) {
                class = classify_from(&mut std::io::Cursor::new(patched.as_slice()));
                normalized_dps = Some(patched);
            }
        }
    }
    if let Some(raw_wps) = wps_rc4_v1_bytes {
        return Some((|| {
            let password = password.ok_or_else(|| ConvertError {
                code: "password_required",
                message: "This document requires a password.".into(),
            })?;
            let decrypted = wps_binary_crypto::decrypt_wps_rc4_v1(&raw_wps, &password).map_err(
                |err| match err {
                    wps_binary_crypto::WpsRc4Error::WrongPassword => ConvertError {
                        code: "password_invalid",
                        message: "Incorrect password. Please try again.".into(),
                    },
                    wps_binary_crypto::WpsRc4Error::Damaged => parse_error(
                        "The encrypted document is damaged or has invalid encryption data.".into(),
                    ),
                },
            )?;
            if decrypted.len() as u64 > MAX_PACKAGE_BYTES {
                return Err(parse_error(
                    "Decrypted document exceeds the 256 MiB limit.".into(),
                ));
            }
            Ok((decrypted, false))
        })());
    }
    let package_size = match cfb::CompoundFile::open(&mut input) {
        Ok(mut file)
            if file.is_stream("/EncryptionInfo") || file.is_stream("/EncryptedPackage") =>
        {
            Some(encrypted_package_size(&mut file))
        }
        Ok(file) if file.walk().nth(1).is_some() => None,
        _ => {
            // The legacy parser also recognizes damaged files with unlinked directory entries.
            let bytes = fs::read(&request.input).ok()?;
            let file = CompoundFile::parse(&bytes).ok()?;
            let envelope = file.entries.iter().any(|entry| {
                entry.kind == 2
                    && !entry.path.contains('/')
                    && matches!(entry.name.as_str(), "EncryptionInfo" | "EncryptedPackage")
            });
            envelope.then(|| {
                Err(parse_error(
                    "The Office encryption metadata is damaged.".into(),
                ))
            })
        }
    };
    if !class.is_encrypted() && package_size.is_none() {
        return None;
    }
    Some((|| {
        if class.family == Family::Irm {
            return Err(ConvertError {
                code: "unsupported_format",
                message: "This document uses Office rights management and requires an authorized Office application.".into(),
            });
        }
        if !class.is_encrypted()
            || (class.family == Family::Agile
                && (class.key_data.is_none() || class.password_key.is_none()))
        {
            return Err(parse_error(
                "The Office encryption metadata is damaged.".into(),
            ));
        }
        if !class.is_supported() {
            return Err(ConvertError {
                code: "unsupported_format",
                message: "This document's encryption method is not supported.".into(),
            });
        }
        let package_size = package_size.transpose()?;
        let password = password.ok_or_else(|| ConvertError {
            code: "password_required",
            message: "This document requires a password.".into(),
        })?;
        if class
            .password_key
            .as_ref()
            .and_then(|key| key.spin_count)
            .is_some_and(|count| count > 1_000_000)
        {
            return Err(parse_error(
                "Document password derivation exceeds the supported work limit.".into(),
            ));
        }
        #[cfg(not(feature = "office-crypto"))]
        {
            drop((password, package_size));
            Err(ConvertError {
                code: "engine_unavailable",
                message: "Office decryption requires the optional converter-office WASM module."
                    .into(),
            })
        }
        #[cfg(feature = "office-crypto")]
        {
            if let Some(size) = package_size {
                let mut output = PackageBuffer {
                    size,
                    bytes: Zeroizing::default(),
                };
                decrypt_ooxml_to(input, &mut output, &password, IntegrityPolicy::default())
                    .map_err(map_error)?;
                if output.bytes.len() != size {
                    return Err(parse_error("Incorrect decrypted package size.".into()));
                }
                return Ok((output.bytes, true));
            }
            let bytes = match normalized_dps {
                Some(patched) => patched,
                None => Zeroizing::new(
                    fs::read(&request.input)
                        .map_err(|_| io_error("Could not read encrypted document.".into()))?,
                ),
            };
            let decrypted = decrypt_binary_office(&bytes, &password)
                .map(Zeroizing::new)
                .map_err(map_error)?;
            if decrypted.len() as u64 > MAX_PACKAGE_BYTES {
                return Err(parse_error(
                    "Decrypted document exceeds the 256 MiB limit.".into(),
                ));
            }
            Ok((decrypted, false))
        }
    })())
}

fn encrypted_package_size(file: &mut cfb::CompoundFile<&mut File>) -> Result<usize, ConvertError> {
    let mut package = file
        .open_stream("/EncryptedPackage")
        .map_err(|_| parse_error("Encrypted package is missing or damaged.".into()))?;
    if package.len() > MAX_PACKAGE_BYTES + (1 << 20) {
        return Err(parse_error(
            "Encrypted package exceeds the supported size limit.".into(),
        ));
    }
    let mut size = [0; 8];
    package
        .read_exact(&mut size)
        .map_err(|_| parse_error("Encrypted package is truncated.".into()))?;
    let size = u64::from_le_bytes(size);
    if size > MAX_PACKAGE_BYTES {
        return Err(parse_error(
            "Decrypted package exceeds the 256 MiB limit.".into(),
        ));
    }
    Ok(size as usize)
}

#[cfg(feature = "office-crypto")]
struct PackageBuffer {
    size: usize,
    bytes: Zeroizing<Vec<u8>>,
}

#[cfg(feature = "office-crypto")]
impl Write for PackageBuffer {
    fn write(&mut self, segment: &[u8]) -> std::io::Result<usize> {
        if segment.len() > self.size - self.bytes.len() {
            return Err(std::io::Error::other(
                "Decrypted package exceeds declared size",
            ));
        }
        if self.bytes.is_empty() {
            self.bytes
                .try_reserve_exact(self.size)
                .map_err(std::io::Error::other)?;
        }
        self.bytes.extend_from_slice(segment);
        Ok(segment.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(feature = "office-crypto")]
fn map_error(error: Error) -> ConvertError {
    match error {
        Error::WrongPassword => ConvertError {
            code: "password_invalid",
            message: "Incorrect password. Please try again.".into(),
        },
        Error::UnsupportedEncryptionVersion(..)
        | Error::UnsupportedAlgorithm { .. }
        | Error::UnsupportedEncryptedContent(_) => ConvertError {
            code: "unsupported_format",
            message: "This document's encryption method is not supported.".into(),
        },
        Error::IntegrityCheckFailed => parse_error(
            "Encrypted document integrity check failed; the file may be damaged.".into(),
        ),
        _ => {
            parse_error("The encrypted document is damaged or has invalid encryption data.".into())
        }
    }
}

/// WASI entry for the optional decrypt-only engine. Parsing and cryptography stay
/// in Rust; hosts simply pass its output back through the ordinary converter.
#[cfg(feature = "office-crypto")]
#[allow(dead_code)] // Only converter-office uses this shared entry point.
pub(super) fn decrypt_main() {
    let started = Instant::now();
    let mut request = Request::default();
    let parsed = parse_request(&mut request);
    let input_size = fs::metadata(&request.input).map_or(0, |metadata| metadata.len());
    let converted = match parsed {
        Err(message) => Err(io_error(message)),
        Ok(()) => decrypt(&mut request)
            .unwrap_or_else(|| {
                Err(ConvertError {
                    code: "unsupported_format",
                    message: "The Office decryption module requires an encrypted Office document."
                        .into(),
                })
            })
            .and_then(|(bytes, envelope)| {
                fs::write(&request.output, bytes.as_slice())
                    .map(|()| envelope)
                    .map_err(|_| io_error("Could not write decrypted document.".into()))
            }),
    };
    let result = match converted {
        Ok(envelope) => {
            let mut result = success(&request, input_size, "office-encryption", "");
            // The next invocation's source is the decrypted package, even on a legacy route.
            if envelope {
                result.source_format.clone_from(&request.target);
            }
            result
        }
        Err(error) => failure(
            &request,
            error.code,
            error.message,
            input_size,
            Some("office-encryption"),
        ),
    };
    let ok = result.ok;
    let written = write_result(&request.result, result, started.elapsed().as_millis());
    drop(request);
    if let Err(error) = written {
        eprintln!("{error}");
        process::exit(1);
    }
    process::exit(if ok { 0 } else { 1 });
}
