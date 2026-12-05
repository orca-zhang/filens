import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executableName } from './agent-platforms.mjs';
import { unzipSync, strFromU8 } from 'fflate';
import { officeProtectionFixtures } from '../packages/converter-client/test/fixtures/office-protection.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const work = await mkdtemp(path.join(os.tmpdir(),'filens-convert-test-'));
const binary = process.env.FILENS_AGENT_BINARY || path.join(root,'dist/agent-lite',executableName(`${process.platform}-${process.arch}`));
const fixtures = path.join(root,'examples/converter/fixtures');
const protectedSandbox = process.platform === 'darwin'
  ? '(version 1)(allow default)(deny file-write* (regex #"/filens-work-[^/]+/(converted[.][^/]+|options[.]json)$"))' : null;
let checks = 0;
function invoke(args,input='',expected=0,sandbox=null) {
  const result = spawnSync(sandbox ? '/usr/bin/sandbox-exec' : binary,
    sandbox ? ['-p',sandbox,binary,...args] : args,
    {cwd:work,input,encoding:'utf8',timeout:120000,maxBuffer:16<<20});
  assert.equal(result.error,undefined,result.error?.message);
  assert.equal(result.status,expected,`${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
  const response = JSON.parse(result.stdout);
  assert.equal(response.version,'filens-agent-v1');
  assert.equal(result.stderr,'');
  checks++;
  return response;
}
try {
  const capacity = invoke(['capacity','--full','--json','--no-ocr']).capacity;
  const pairs = JSON.parse(await readFile(path.join(root,'wasm/converter-core/manifest/conversions.json'),'utf8'));
  const cliPairs = pairs.filter(pair => pair.previewOnly !== true && pair.sourceFormat !== pair.targetFormat);
  assert.deepEqual(capacity.conversionPairs,cliPairs,'CLI must discover non-preview cross-format pairs from the running WASM');
  for (const [sourceFormat, targetFormat, errorCode] of [
    ['dgn', 'cad-json', 'invalid_request'],
    ['rvt', 'glb', 'unsupported_format']
  ]) {
    const input = path.join(fixtures,'graphics',`sample.${sourceFormat}`);
    const output = path.join(work,`preview-only.${targetFormat}`);
    const response = invoke(['convert',input,output],'',2);
    assert.equal(response.error.code,errorCode);
    await assert.rejects(stat(output),{code:'ENOENT'});
  }
  for (const [fixture,target,entry,token] of [
    ['doc/sample.doc','docx','word/document.xml','Fixture'],
    ['doc/sample.wps','docx','word/document.xml','Fixture'],
    ['doc/sample.rtf','docx','word/document.xml','42'],
    ['xls/sample.csv','xlsx','xl/worksheets/sheet1.xml','56.5'],
    ['ppt/sample.ppt','pptx','ppt/presentation.xml',null],
    ['ppt/sample.odp','pptx','ppt/presentation.xml',null],
  ]) {
    const output = path.join(work,`${path.basename(fixture)}.${target}`);
    const r = invoke(['convert',path.join(fixtures,fixture),output]);
    assert.equal(r.op,'convert'); assert.equal(r.ok,true);
    assert.equal(r.output.path,output); assert.equal(r.conversion.fidelity,'lightweight');
    const bytes = await readFile(output); assert.equal(r.output.bytes,bytes.length);
    const zip = unzipSync(bytes);
    assert.ok(zip['[Content_Types].xml']); assert.ok(zip[entry],entry);
    if (token) assert.ok(strFromU8(zip[entry]).includes(token),`${fixture}: ${token}`);
  }
  const encrypted = path.join(root,'packages/converter-client/test/fixtures/password/agile.docx');
  const password = ' filens 密码🔐 ';
  const unlocked = path.join(work,'unlocked.docx');
  if (protectedSandbox) {
    const output = path.join(work, 'blocked.xlsx');
    const blocked = invoke(['convert', path.join(fixtures, 'xls/sample.csv'), output, '--workspace', 'disk'], '', 3, protectedSandbox);
    assert.equal(blocked.error.code, 'io_error');
    await assert.rejects(stat(output), { code: 'ENOENT' });
  }
  const encryptedRequest = {op:'convert',input:encrypted,output:unlocked,workspace:'disk'};
  const required = invoke([],JSON.stringify(encryptedRequest),3);
  assert.equal(required.error.code,'password_required');
  const rejected = invoke([],JSON.stringify({...encryptedRequest,options:{password:'incorrect'}}),3,protectedSandbox);
  assert.equal(rejected.error.code,'password_invalid');
  await assert.rejects(stat(unlocked), { code: 'ENOENT' });
  const decrypted = invoke([],JSON.stringify({...encryptedRequest,options:{password}}),0,protectedSandbox);
  const unlockedBytes = await readFile(decrypted.output.path);
  assert.ok(strFromU8(unzipSync(unlockedBytes)['word/document.xml']).includes('Fixture DOCX document'));
  assert.ok(!JSON.stringify(decrypted).includes(password), 'conversion output metadata must exclude credentials');
  const canceledProtected = invoke(['-', '--timeout', '1ns'], JSON.stringify({ ...encryptedRequest, force: true, options: { password } }), 1, protectedSandbox);
  assert.equal(canceledProtected.error.code, 'canceled');
  assert.deepEqual(await readFile(unlocked), unlockedBytes);
  const empty = { ...encryptedRequest, input: path.join(path.dirname(encrypted), 'empty-agile.docx'), output: path.join(work, 'empty-unlocked.docx') };
  assert.equal(invoke([], JSON.stringify(empty), 3).error.code, 'password_required');
  assert.equal(invoke([], JSON.stringify({ ...empty, options: { password: 'wrong' } }), 3).error.code, 'password_invalid');
  const emptyUnlocked = invoke([], JSON.stringify({ ...empty, options: { password: '' } }), 0, protectedSandbox);
  assert.ok(strFromU8(unzipSync(await readFile(emptyUnlocked.output.path))['word/document.xml']).includes('Fixture DOCX document'));
  const wps = path.join(work, 'office-envelope.wps');
  const wpsOutput = path.join(work, 'from-wps.docx');
  await copyFile(encrypted, wps);
  const wpsResult = invoke([], JSON.stringify({ ...encryptedRequest, input: wps, output: wpsOutput, options: { password } }));
  assert.ok(strFromU8(unzipSync(await readFile(wpsResult.output.path))['word/document.xml']).includes('Fixture DOCX document'));
  if (process.env.FILENS_LARGE_OFFICE_FIXTURE) {
    const input = path.resolve(root, process.env.FILENS_LARGE_OFFICE_FIXTURE);
    const output = path.join(work, 'large-unlocked.docx');
    const large = invoke([], JSON.stringify({ ...encryptedRequest, input, output, options: { password } }), 0, protectedSandbox);
    const zip = unzipSync(await readFile(large.output.path));
    assert.ok(strFromU8(zip['word/document.xml']).includes('Fixture DOCX document'));
    assert.equal(zip['filens-test-padding.txt'].length, 32 << 20);
  }
  for (const { name, bytes, code, message } of officeProtectionFixtures(await readFile(encrypted))) {
    const input = path.join(work, name);
    const output = path.join(work, `converted-${name}`);
    await writeFile(input, bytes);
    const response = invoke([], JSON.stringify({ ...encryptedRequest, input, output }), code === 'unsupported_format' ? 2 : 3);
    assert.equal(response.error.code, code);
    assert.equal(response.error.message, message);
    await assert.rejects(stat(output), { code: 'ENOENT' });
  }
  const conflict = invoke(['convert',encrypted,'conflict.docx','--ask-password','--password',password],'',2);
  assert.equal(conflict.error.code,'invalid_request');
  assert.ok(!JSON.stringify(conflict).includes(password));
  for (const [fixture,target,signature] of [
    ['raw/sample.dng','jpg',[0xff,0xd8]],
    ['image/sample.icns','png',[0x89,0x50,0x4e,0x47]],
    ['image/sample.ppm','png',[0x89,0x50,0x4e,0x47]],
    ['design/sample.psd','png',[0x89,0x50,0x4e,0x47]],
    ['design/sample.psb','png',[0x89,0x50,0x4e,0x47]],
    ['design/sample.ai','pdf',[0x25,0x50,0x44,0x46]],
    ['design/sample.eps','pdf',[0x25,0x50,0x44,0x46]],
    ['design/sample.ps','pdf',[0x25,0x50,0x44,0x46]],
  ]) {
    const output = path.join(work,`${path.basename(fixture)}.${target}`);
    const r = invoke(['convert',path.join(fixtures,fixture),'--output',output,'--json']);
    assert.equal(r.ok,true);
    assert.deepEqual([...(await readFile(output)).subarray(0,signature.length)],signature);
  }
  const text = path.join(work,'季度 报告.txt'); await writeFile(text,'中文转换证据 Budget 42\n');
  const inferred = invoke(['convert',text,'--to','docx']);
  const destination = path.join(work,'季度 报告.docx');
  assert.equal(inferred.output.path,destination);
  assert.match(strFromU8(unzipSync(await readFile(destination))['word/document.xml']),/中文转换证据/);
  const existing = await readFile(destination);
  assert.equal(invoke(['convert',text,destination],'',2).error.code,'invalid_request');
  assert.deepEqual(await readFile(destination),existing);
  await writeFile(text,'Replacement evidence 43\n');
  const forced = invoke(['convert',text,destination,'--force']); assert.equal(forced.ok,true);
  assert.match(strFromU8(unzipSync(await readFile(destination))['word/document.xml']),/Replacement evidence 43/);
  assert.equal(invoke(['convert',text,text,'--force','--to','docx'],'',2).error.code,'invalid_request');
  const pipedOutput = path.join(work,'from-json.docx');
  assert.equal(invoke([],JSON.stringify({op:'convert',input:text,output:pipedOutput,options:{locale:'zh-CN'}})).ok,true);
  const disguised = path.join(work,'source.blob'); await copyFile(text,disguised);
  assert.equal(invoke(['convert',disguised,'--from','txt','--to','docx']).ok,true);
  const untouched = path.join(work,'untouched.pdf'); await writeFile(untouched,'keep this file');
  assert.equal(invoke(['convert',text,untouched,'--force'],'',2).error.code,'unsupported_format');
  assert.equal(await readFile(untouched,'utf8'),'keep this file');
  const corrupt = path.join(work,'corrupt.docm'); await writeFile(corrupt,'not a ZIP package');
  assert.equal(invoke(['convert',corrupt,destination,'--force'],'',3).error.code,'parse_error');
  assert.match(strFromU8(unzipSync(await readFile(destination))['word/document.xml']),/Replacement evidence 43/);
  const canceled = path.join(work,'canceled.docx');
  assert.equal(invoke(['convert',text,canceled,'--timeout','1ns'],'',1).error.code,'canceled');
  await assert.rejects(stat(canceled),{code:'ENOENT'});
  console.log(`Convert CLI: ${checks} checks passed, including DOC/WPS/RTF/ODP/PPT/CSV/RAW/ICNS/PPM, ZIP contents, JSON requests, overwrite protection and cancellation.`);
} finally { await rm(work,{recursive:true,force:true}); }
