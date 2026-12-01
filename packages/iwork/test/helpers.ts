import { createCipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function readFixture(fileName: string): Promise<Uint8Array> {
  const buffer = await fs.readFile(path.join(ROOT, fileName));
  return new Uint8Array(buffer);
}

export async function repackageIworkFixture(source: Uint8Array, folder: string, nestedIndex: boolean): Promise<Uint8Array> {
  const original = await JSZip.loadAsync(source);
  const result = new JSZip();
  const root = folder ? result.folder(folder)! : result;
  const index = nestedIndex ? new JSZip() : root;
  for (const file of Object.values(original.files)) {
    if (!file.dir) (file.name.startsWith('Index/') ? index : root).file(file.name, await file.async('uint8array'));
  }
  if (nestedIndex) root.file('Index.zip', await index.generateAsync({ type: 'uint8array' }));
  return result.generateAsync({ type: 'uint8array' });
}

export async function encryptIworkFixture(source: Uint8Array, credential: string): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(source);
  const salt = randomBytes(16), iv = randomBytes(16);
  const key = pbkdf2Sync(credential, salt, 100_000, 16, 'sha1');
  const encrypt = (data: Uint8Array, iv: Uint8Array, pad = true) => {
    const cipher = createCipheriv('aes-128-cbc', key, iv).setAutoPadding(pad);
    return Buffer.concat([cipher.update(data), cipher.final()]);
  };
  const prefix = Buffer.alloc(8);
  prefix.writeUInt16LE(2, 0);
  prefix.writeUInt16LE(1, 2);
  prefix.writeUInt32LE(100_000, 4);
  const challenge = randomBytes(32);
  const digest = createHash('sha256').update(challenge).digest();
  zip.file('.iwpv2', Buffer.concat([prefix, salt, iv, encrypt(Buffer.concat([challenge, digest]), iv, false)]));
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !(entry.name.endsWith('.iwa') || entry.name.startsWith('Data/') || entry.name === 'Metadata/BuildVersionHistory.plist')) continue;
    const entryIv = randomBytes(16);
    const data = Buffer.concat([randomBytes(16), await entry.async('uint8array')]);
    zip.file(entry.name, Buffer.concat([entryIv, encrypt(data, entryIv), randomBytes(20)]));
  }
  return zip.generateAsync({ type: 'uint8array' });
}
