import assert from 'node:assert/strict';
import * as cfb from 'cfb';

function word(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function lengthPrefixedUnicode(value) {
  const bytes = Buffer.from(value, 'utf16le');
  return Buffer.concat([word(bytes.length), bytes, Buffer.alloc((4 - bytes.length % 4) % 4)]);
}

function writeCompoundFile(file) {
  const bytes = cfb.write(file, { type: 'buffer' });
  // The JS writer pads this single FAT sector with ENDOFCHAIN. Unused entries are FREESECT.
  assert.equal(bytes.readUInt32LE(44), 1);
  const sectorSize = 512;
  const sectors = bytes.length / sectorSize - 1;
  const fat = (bytes.readUInt32LE(76) + 1) * sectorSize;
  bytes.fill(0xff, fat + sectors * 4, fat + sectorSize);
  return bytes;
}

export function officeProtectionFixtures(source) {
  const replaceStream = (name, update) => {
    const file = cfb.read(source, { type: 'buffer' });
    const content = Buffer.from(cfb.find(file, `/${name}`).content);
    cfb.utils.cfb_del(file, `/${name}`);
    cfb.utils.cfb_add(file, name, update(content));
    return writeCompoundFile(file);
  };

  const extensible = replaceStream('EncryptionInfo', info => {
    // MS-OFFCRYPTO names version 4.3 as provider-defined extensible encryption.
    info.writeUInt16LE(3, 2);
    return info;
  });
  const truncated = replaceStream('EncryptionInfo', info => info.subarray(0, 6));
  const malformed = replaceStream('EncryptionInfo', info => Buffer.concat([info.subarray(0, 8), Buffer.from('<encryption><keyData')]));
  const truncatedPackage = replaceStream('EncryptedPackage', content => content.subarray(0, 7));
  const oversizedPackage = replaceStream('EncryptedPackage', content => {
    content.writeBigUInt64LE(1n << 29n);
    return content;
  });

  const container = cfb.utils.cfb_new();
  const rightsMap = Buffer.concat([word(1), word(0), lengthPrefixedUnicode('EncryptedPackage'),
    lengthPrefixedUnicode('DRMEncryptedDataSpace')]);
  cfb.utils.cfb_add(container, '\u0006DataSpaces/DataSpaceMap', Buffer.concat([word(8), word(1), word(rightsMap.length + 4), rightsMap]));
  cfb.utils.cfb_add(container, 'EncryptedPackage', Buffer.from('Synthetic rights-managed payload'));

  return [
    { name: 'office-extensible.docx', bytes: extensible, code: 'unsupported_format', message: "This document's encryption method is not supported." },
    { name: 'office-truncated-info.docx', bytes: truncated, code: 'parse_error', message: 'The Office encryption metadata is damaged.' },
    { name: 'office-malformed-agile.docx', bytes: malformed, code: 'parse_error', message: 'The Office encryption metadata is damaged.' },
    { name: 'office-truncated-package.docx', bytes: truncatedPackage, code: 'parse_error', message: 'Encrypted package is truncated.' },
    { name: 'office-oversized-package.docx', bytes: oversizedPackage, code: 'parse_error', message: 'Decrypted package exceeds the 256 MiB limit.' },
    { name: 'office-rights-managed.docx', bytes: writeCompoundFile(container), code: 'unsupported_format',
      message: 'This document uses Office rights management and requires an authorized Office application.' }
  ];
}
