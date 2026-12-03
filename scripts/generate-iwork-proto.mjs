import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import protobuf from 'protobufjs/light.js';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const protoDir = join(rootDir, 'packages', 'iwork', 'vendor', 'iwork-converter', 'proto');
const outputJsonFile = join(rootDir, 'packages', 'iwork', 'src', 'generated', 'iwork-proto.json');
const outputTsFile = join(rootDir, 'packages', 'iwork', 'src', 'generated', 'iwork-proto.ts');
const typeMapsTsFile = join(rootDir, 'packages', 'iwork', 'src', 'generated', 'type-maps.ts');
const pbjsBin = resolve(rootDir, 'node_modules', 'protobufjs-cli', 'bin', 'pbjs');

const protoFiles = readdirSync(protoDir)
  .filter((file) => file.endsWith('.proto'))
  .map((file) => join(protoDir, file));

if (!protoFiles.length) {
  throw new Error(`No .proto files found in ${protoDir}`);
}

mkdirSync(dirname(outputJsonFile), { recursive: true });

execFileSync(process.execPath, [pbjsBin, '-t', 'json', '-p', protoDir, '-o', outputJsonFile, ...protoFiles], {
  cwd: rootDir,
  stdio: 'inherit'
});

if (!statSync(outputJsonFile).size) {
  throw new Error(`Failed to generate protobuf descriptor at ${outputJsonFile}`);
}

const commonTypeMap = JSON.parse(
  readFileSync(join(rootDir, 'packages', 'iwork', 'vendor', 'iwork-converter', 'codegen', 'Common.json'), 'utf8')
);
const keynoteTypeMap = JSON.parse(
  readFileSync(join(rootDir, 'packages', 'iwork', 'vendor', 'iwork-converter', 'codegen', 'Keynote.json'), 'utf8')
);
const numbersTypeMap = JSON.parse(
  readFileSync(join(rootDir, 'packages', 'iwork', 'vendor', 'iwork-converter', 'codegen', 'Numbers.json'), 'utf8')
);
const pagesTypeMap = JSON.parse(
  readFileSync(join(rootDir, 'packages', 'iwork', 'vendor', 'iwork-converter', 'codegen', 'Pages.json'), 'utf8')
);

const descriptor = JSON.parse(readFileSync(outputJsonFile, 'utf8'));
const schema = protobuf.Root.fromJSON(descriptor);
const messageIndexes = new Map();
const messages = [];

function include(type) {
  if (!(type instanceof protobuf.Type) || messageIndexes.has(type.fullName)) return;
  messageIndexes.set(type.fullName, messages.length);
  messages.push(type);
  for (const field of type.fieldsArray) {
    include(field.resolve().resolvedType);
  }
}

include(schema.lookupType('TSP.ArchiveInfo'));
for (const mapping of [commonTypeMap, keynoteTypeMap, numbersTypeMap, pagesTypeMap]) {
  for (const name of Object.values(mapping)) include(schema.lookup(name));
}

// Keep the full descriptor JSON for tooling and resolve field layouts at build time.
const layouts = messages.map(type => {
  const fields = {}, repeated = [], required = [];
  for (const field of type.fieldsArray) {
    if (field.map || field.delimited) throw new Error(`Unsupported iWork field layout: ${field.fullName}`);
    const valueType = field.resolvedType instanceof protobuf.Type ? messageIndexes.get(field.resolvedType.fullName)
      : field.resolvedType instanceof protobuf.Enum ? 'int32' : field.type;
    fields[field.id] = field.repeated ? [field.name, valueType, true] : [field.name, valueType];
    if (field.repeated) repeated.push(field.name);
    if (field.required) required.push(field.name);
  }
  return [fields, repeated, required];
});
const indexes = Object.fromEntries([...messageIndexes].map(([name, index]) => [name.slice(1), index]));
writeFileSync(outputTsFile, `import type { IworkMessageLayout } from '../parser/protobuf';\n` +
  `export const messageIndexes: Record<string, number | undefined> = ${JSON.stringify(indexes)};\n` +
  `export const messageLayouts: readonly IworkMessageLayout[] = ${JSON.stringify(layouts)};\n`);

writeFileSync(
  typeMapsTsFile,
  [
    `export const commonTypeMap: Record<string, string> = ${JSON.stringify(commonTypeMap)};`,
    `export const keynoteTypeMap: Record<string, string> = ${JSON.stringify(keynoteTypeMap)};`,
    `export const numbersTypeMap: Record<string, string> = ${JSON.stringify(numbersTypeMap)};`,
    `export const pagesTypeMap: Record<string, string> = ${JSON.stringify(pagesTypeMap)};`,
    ''
  ].join('\n')
);
