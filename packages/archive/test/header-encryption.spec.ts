import { describe, expect, it } from 'vitest';
import { detectEncryptedArchiveHeader } from '../src/header-encryption';

function buildRar5Header(headerType: number): Uint8Array {
  return new Uint8Array([
    // RAR5 signature
    0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00,
    // CRC32 placeholder
    0xaa, 0xbb, 0xcc, 0xdd,
    // vint headerSize = 4, vint headerType
    0x04, headerType, 0x00, 0x00
  ]);
}

function buildRar4Header(flags: number): Uint8Array {
  return new Uint8Array([
    // RAR4 signature
    0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00,
    // HEAD_CRC (2), HEAD_TYPE = 0x73 (MAIN_HEAD), HEAD_FLAGS (2 LE), HEAD_SIZE (2 LE)
    0x00, 0x00, 0x73, flags & 0xff, (flags >> 8) & 0xff, 0x0d, 0x00
  ]);
}

function build7zHeader(encodedHeaderBytes: number[]): Uint8Array {
  const payloadOffset = 8;
  const total = new Uint8Array(32 + payloadOffset + encodedHeaderBytes.length);
  // 7z signature
  total.set([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04], 0);
  const view = new DataView(total.buffer);
  view.setUint32(12, payloadOffset, true);
  view.setUint32(20, encodedHeaderBytes.length, true);
  total.set(encodedHeaderBytes, 32 + payloadOffset);
  return total;
}

describe('RAR5, RAR4, and 7z archive header encryption detection (Track D > E1)', () => {
  it('detects RAR5 HEAD_CRYPT (type 4) vs standard HEAD_MAIN (type 1)', () => {
    expect(detectEncryptedArchiveHeader(buildRar5Header(4))).toEqual({ format: 'rar5', headerEncrypted: true });
    expect(detectEncryptedArchiveHeader(buildRar5Header(1))).toEqual({ format: 'rar5', headerEncrypted: false });
  });

  it('detects RAR4 MHD_PASSWORD (0x0080) header encryption flag', () => {
    expect(detectEncryptedArchiveHeader(buildRar4Header(0x0080))).toEqual({ format: 'rar4', headerEncrypted: true });
    expect(detectEncryptedArchiveHeader(buildRar4Header(0x0001))).toEqual({ format: 'rar4', headerEncrypted: false });
  });

  it('detects 7z kEncodedHeader (0x17) with AES-256-SHA256 coder ID (06 F1 07 01)', () => {
    const encrypted7z = build7zHeader([0x17, 0x06, 0x07, 0x0b, 0x01, 0x00, 0x24, 0x06, 0xf1, 0x07, 0x01, 0x00]);
    const lzmaOnly7z = build7zHeader([0x17, 0x06, 0x07, 0x0b, 0x01, 0x00, 0x03, 0x03, 0x01, 0x01, 0x00]);
    const plainHeader7z = build7zHeader([0x01, 0x04, 0x00]);

    expect(detectEncryptedArchiveHeader(encrypted7z)).toEqual({ format: '7z', headerEncrypted: true });
    expect(detectEncryptedArchiveHeader(lzmaOnly7z)).toEqual({ format: '7z', headerEncrypted: false });
    expect(detectEncryptedArchiveHeader(plainHeader7z)).toEqual({ format: '7z', headerEncrypted: false });
  });

  it('handles truncated or non-archive inputs safely', () => {
    expect(detectEncryptedArchiveHeader(new Uint8Array([]))).toBeUndefined();
    expect(detectEncryptedArchiveHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBeUndefined();
    expect(detectEncryptedArchiveHeader(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))).toEqual({
      format: '7z',
      headerEncrypted: false
    });
  });
});
