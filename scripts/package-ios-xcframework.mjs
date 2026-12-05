import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertReleaseDirectory } from './agent-release-privacy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [source = path.join(root, 'sdk/ios'), destination = path.join(root, 'dist/mobile-sdk')] = process.argv.slice(2);
const sdkDirectory = path.resolve(source), output = path.resolve(destination);
const sources = path.join(sdkDirectory, 'Sources/FilensPreview');
const resources = path.join(sources, 'Resources/filens');
const manifest = await readFile(path.resolve(sdkDirectory, '../release.json'), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return readFile(path.resolve(sdkDirectory, '../../manifest.json'), 'utf8');
});
const { version } = JSON.parse(manifest);
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Missing iOS SDK release version.');
for (const file of ['mobile.html', 'mobile.js', 'filens.js.br', 'THIRD-PARTY-NOTICES.txt.br', 'LICENSE']) {
  const info = await stat(path.join(resources, file)).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!info?.isFile() || info.size === 0) {
    throw new Error(`Missing ${file}. Build the mobile SDK or prepare the extracted SDK runtime first.`);
  }
}
try {
  execFileSync('xcodebuild', ['-version'], { stdio: 'pipe' });
} catch { throw new Error('Install Xcode and select its developer directory before building the iOS XCFramework.'); }

const moduleName = 'FilensPreview';
const swiftFiles = (await readdir(sources)).filter(file => file.endsWith('.swift')).sort().map(file => path.join(sources, file));
const archiveName = `filens-ios-xcframework-${version}.zip`;
await mkdir(output, { recursive: true });
const work = await mkdtemp(path.join(output, '.ios-xcframework-'));
try {
  const device = await framework('iphoneos', ['arm64'], 'iPhoneOS');
  const simulator = await framework('iphonesimulator', ['arm64', 'x86_64'], 'iPhoneSimulator');
  const xcframework = path.join(work, `${moduleName}.xcframework`);
  execFileSync('xcodebuild', ['-create-xcframework', '-framework', device, '-framework', simulator, '-output', xcframework], { stdio: 'inherit' });
  await assertReleaseDirectory(xcframework);
  execFileSync('zip', ['-q', '-9', '-X', '-r', archiveName, path.basename(xcframework)], { cwd: work, stdio: 'inherit' });
  const archive = path.join(work, archiveName);
  execFileSync('unzip', ['-tq', archive], { stdio: 'inherit' });
  const checksum = createHash('sha256').update(await readFile(archive)).digest('hex');
  await rename(archive, path.join(output, archiveName));
  console.log(JSON.stringify({ archive: path.join(output, archiveName), version, sha256: checksum }));
} finally {
  await rm(work, { recursive: true, force: true });
}

async function framework(sdk, architectures, platform) {
  const directory = path.join(work, sdk, `${moduleName}.framework`);
  const modules = path.join(directory, 'Modules', `${moduleName}.swiftmodule`);
  await mkdir(modules, { recursive: true });
  const sdkPath = execFileSync('xcrun', ['--sdk', sdk, '--show-sdk-path'], { encoding: 'utf8' }).trim();
  const executable = path.join(directory, moduleName);
  const binaries = [];
  for (const arch of architectures) {
    const simulatorSuffix = sdk === 'iphonesimulator' ? '-simulator' : '';
    const target = `${arch}-apple-ios15.0${simulatorSuffix}`;
    const module = path.join(modules, `${arch}-apple-ios${simulatorSuffix}`);
    const binary = architectures.length === 1 ? executable : path.join(work, `${sdk}-${arch}`);
    execFileSync('xcrun', ['--sdk', sdk, 'swiftc', '-sdk', sdkPath, '-target', target, '-swift-version', '5',
      '-O', '-parse-as-library', '-enable-library-evolution', '-module-name', moduleName, '-emit-library',
      '-file-prefix-map', `${sdkDirectory}=/filens-sdk`,
      '-emit-module', '-emit-module-path', path.join(work, `${sdk}-${arch}.swiftmodule`),
      '-emit-module-interface-path', `${module}.swiftinterface`,
      '-Xlinker', '-install_name', '-Xlinker', `@rpath/${moduleName}.framework/${moduleName}`,
      ...swiftFiles, '-o', binary], { stdio: 'inherit' });
    binaries.push(binary);
  }
  if (binaries.length > 1) execFileSync('xcrun', ['lipo', '-create', ...binaries, '-output', executable], { stdio: 'inherit' });
  await cp(resources, path.join(directory, 'filens'), { recursive: true });
  await writeFile(path.join(directory, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleExecutable</key><string>${moduleName}</string>
<key>CFBundleIdentifier</key><string>app.filens.preview</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundleName</key><string>${moduleName}</string>
<key>CFBundlePackageType</key><string>FMWK</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>CFBundleSupportedPlatforms</key><array><string>${platform}</string></array>
<key>MinimumOSVersion</key><string>15.0</string>
</dict></plist>\n`);
  return directory;
}
