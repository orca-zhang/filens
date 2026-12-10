export interface ArchiveHeaderEncryptionInfo {
  format: 'rar5' | 'rar4' | '7z';
  headerEncrypted: boolean;
}

const RAR5_MAGIC = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00];
const RAR4_MAGIC = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00];
const SEVENZIP_MAGIC = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
// 7z AES-256 + SHA-256 coder method ID (06 F1 07 01)
const SEVENZIP_AES_CODER_ID = [0x06, 0xf1, 0x07, 0x01];

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function readRar5Vint(bytes: Uint8Array, offset: number): { value: number; next: number } | undefined {
  let value = 0;
  let shift = 0;
  for (let i = 0; i < 10 && offset + i < bytes.length; i++) {
    const byte = bytes[offset + i];
    value += (byte & 0x7f) * Math.pow(2, shift);
    if ((byte & 0x80) === 0) {
      return { value, next: offset + i + 1 };
    }
    shift += 7;
  }
  return undefined;
}

function containsSequence(bytes: Uint8Array, start: number, end: number, seq: readonly number[]): boolean {
  const limit = Math.min(end, bytes.length) - seq.length;
  for (let i = start; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < seq.length; j++) {
      if (bytes[i + j] !== seq[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

/**
 * Inspects raw archive header bytes to detect RAR5/RAR4/7z header-level encryption
 * before full archive extraction.
 */
export function detectEncryptedArchiveHeader(bytes: Uint8Array): ArchiveHeaderEncryptionInfo | undefined {
  if (hasPrefix(bytes, RAR5_MAGIC)) {
    // RAR5 first block begins at offset 8: CRC32 (4 bytes) + vint headerSize + vint headerType
    const size = readRar5Vint(bytes, 12);
    if (!size) return { format: 'rar5', headerEncrypted: false };
    const type = readRar5Vint(bytes, size.next);
    // RAR5 HEAD_CRYPT == 4 indicates archive-level header encryption
    return { format: 'rar5', headerEncrypted: type?.value === 4 };
  }

  if (hasPrefix(bytes, RAR4_MAGIC)) {
    // RAR4 MAIN_HEAD starts at offset 7: HEAD_CRC (2) + HEAD_TYPE (1 == 0x73) + HEAD_FLAGS (2)
    if (bytes.length < 12 || bytes[9] !== 0x73) {
      return { format: 'rar4', headerEncrypted: false };
    }
    const flags = bytes[10] | (bytes[11] << 8);
    // MHD_PASSWORD == 0x0080 indicates encrypted block headers
    return { format: 'rar4', headerEncrypted: (flags & 0x0080) !== 0 };
  }

  if (hasPrefix(bytes, SEVENZIP_MAGIC)) {
    if (bytes.length < 32) return { format: '7z', headerEncrypted: false };
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const nextOffsetLow = view.getUint32(12, true);
    const nextOffsetHigh = view.getUint32(16, true);
    const nextSizeLow = view.getUint32(20, true);
    const nextSizeHigh = view.getUint32(24, true);
    if (nextOffsetHigh > 0x1fffff || nextSizeHigh > 0x1fffff) {
      return { format: '7z', headerEncrypted: false };
    }
    const headerStart = 32 + nextOffsetHigh * 0x100000000 + nextOffsetLow;
    const headerSize = nextSizeHigh * 0x100000000 + nextSizeLow;
    if (headerStart >= bytes.length || headerSize <= 0) {
      return { format: '7z', headerEncrypted: false };
    }
    const headerEnd = Math.min(bytes.length, headerStart + headerSize);
    // 0x17 == kEncodedHeader; check for 7z AES-256-SHA256 coder ID inside the encoded header descriptor
    const isEncodedHeader = bytes[headerStart] === 0x17;
    const hasAesCoder = isEncodedHeader && containsSequence(bytes, headerStart + 1, headerEnd, SEVENZIP_AES_CODER_ID);
    return { format: '7z', headerEncrypted: hasAesCoder };
  }

  return undefined;
}
