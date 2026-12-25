#!/usr/bin/env node
// Build standalone Universal macOS AGY Prism Studio.app & .dmg for AGY Prism Studio (agy-prism-studio).
// Zero external npm dependencies: uses built-in Node zlib + macOS swiftc / lipo / codesign / hdiutil.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSemver } from './bump-version.mjs';
import {
  ROOT_DIR,
  cdp,
  createManifest,
  resolveActiveConfigFile,
  collectOptionalOmniTopEntries,
  collectNativePluginEntries,
  createInstallManifestPayload,
  INSTALL_MANIFEST_FILENAME,
  renderPrismIconPng,
  buildIcns,
} from './build-common.mjs';

const __filename = fileURLToPath(import.meta.url);

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateInfoPlist(version = cdp.PLUGIN_VERSION) {
  const safeShortVersion = escapeXml(version);
  const parsedVer = parseSemver(version);
  const numericMatch = String(version).match(/^\d+(?:\.\d+){0,2}/);
  const fallbackVer = parseSemver(cdp.PLUGIN_VERSION)?.windows4 || '1.0.9.2';
  const safeBundleVersion = escapeXml(parsedVer?.windows4 || (numericMatch ? numericMatch[0] : fallbackVer));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>vi_VN</string>
  <key>CFBundleDisplayName</key>
  <string>AGY Prism Studio</string>
  <key>CFBundleExecutable</key>
  <string>AGY Prism Studio</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>io.github.dung-vu.agy-prism-studio</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>AGY Prism Studio</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${safeShortVersion}</string>
  <key>CFBundleSignature</key>
  <string>????</string>
  <key>CFBundleVersion</key>
  <string>${safeBundleVersion}</string>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
`;
}

function ensureMacosTools() {
  if (process.platform !== 'darwin') {
    throw new Error('macOS app build requires macOS (swiftc, lipo, codesign, hdiutil)');
  }
  const sdkPath = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const swiftc = execFileSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' }).trim();
  const lipo = execFileSync('xcrun', ['--find', 'lipo'], { encoding: 'utf8' }).trim();
  return { sdkPath, swiftc, lipo };
}

function detectSupportedSwiftArches({ swiftc, lipo } = {}) {
  const allArches = ['arm64', 'x86_64'];
  if (process.platform !== 'darwin') {
    return allArches;
  }
  const hostArch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  try {
    const resolvedSwiftc = swiftc || execFileSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' }).trim();
    const resolvedLipo = lipo || execFileSync('xcrun', ['--find', 'lipo'], { encoding: 'utf8' }).trim();
    const swiftLibDir = path.join(path.dirname(path.dirname(resolvedSwiftc)), 'lib', 'swift', 'macosx');
    const compatLibs = ['libswiftCompatibility56.a', 'libswiftCompatibilityConcurrency.a']
      .map((name) => path.join(swiftLibDir, name))
      .filter((p) => fs.existsSync(p));
    if (compatLibs.length === 0) {
      return allArches;
    }
    let supported = [...allArches];
    for (const libPath of compatLibs) {
      const out = execFileSync(resolvedLipo, ['-archs', libPath], { encoding: 'utf8' }).trim();
      const tokens = new Set(out.split(/\s+/).filter(Boolean));
      supported = supported.filter((arch) => tokens.has(arch));
    }
    return supported.length > 0 ? supported : [hostArch];
  } catch {
    return [hostArch];
  }
}

function compileUniversalSwift({
  swiftc,
  lipo,
  sdkPath,
  sources,
  frameworks = [],
  outputPath,
  stageDir,
  name,
  arches = ['arm64', 'x86_64'],
}) {
  const targetArches = Array.isArray(arches) && arches.length > 0 ? arches : ['arm64', 'x86_64'];
  const slices = [];
  for (const arch of targetArches) {
    const sliceOut = path.join(stageDir, `${name}-${arch}`);
    const args = [
      '-swift-version', '5',
      '-warnings-as-errors',
      '-O',
      '-sdk', sdkPath,
      '-target', `${arch}-apple-macos11.0`,
    ];
    for (const fw of frameworks) {
      args.push('-framework', fw);
    }
    args.push(...sources, '-o', sliceOut);
    execFileSync(swiftc, args, { stdio: 'inherit' });
    slices.push(sliceOut);
  }
  if (slices.length === 1) {
    fs.copyFileSync(slices[0], outputPath);
  } else {
    execFileSync(lipo, ['-create', ...slices, '-output', outputPath], { stdio: 'inherit' });
  }
  fs.chmodSync(outputPath, 0o755);
}

function generateIcnsFile(outPath, stageDir) {
  try {
    const iconsetDir = path.join(stageDir, 'AppIcon.iconset');
    fs.mkdirSync(iconsetDir, { recursive: true });
    const iconsetSpecs = [
      ['icon_16x16.png', 16],
      ['icon_16x16@2x.png', 32],
      ['icon_32x32.png', 32],
      ['icon_32x32@2x.png', 64],
      ['icon_128x128.png', 128],
      ['icon_128x128@2x.png', 256],
      ['icon_256x256.png', 256],
      ['icon_256x256@2x.png', 512],
      ['icon_512x512.png', 512],
      ['icon_512x512@2x.png', 1024],
    ];
    for (const [filename, size] of iconsetSpecs) {
      fs.writeFileSync(path.join(iconsetDir, filename), renderPrismIconPng(size));
    }
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', outPath], { stdio: 'inherit' });
  } catch {
    fs.writeFileSync(outPath, buildIcns());
  }
}

function createDmgWithRetry(srcFolder, dmgPath) {
  const maxAttempts = 3;
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (fs.existsSync(dmgPath)) fs.rmSync(dmgPath, { force: true });
      execFileSync(
        'hdiutil',
        ['create', '-volname', 'AGY Prism Studio', '-srcfolder', srcFolder, '-ov', '-format', 'UDZO', dmgPath],
        { stdio: 'inherit' }
      );
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
      }
    }
  }
  throw lastErr;
}

function dirSizeBytes(dirPath) {
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

function buildMacosApp({
  appOut = path.join(ROOT_DIR, 'AGY Prism Studio.app'),
  dmgOut = path.join(ROOT_DIR, 'AGY-Prism-Studio-macOS-universal.dmg'),
  createDmg = true,
  configPath,
  version = cdp.PLUGIN_VERSION,
  arches = ['arm64', 'x86_64'],
} = {}) {
  const targetArches = Array.isArray(arches) && arches.length > 0 ? [...arches] : ['arm64', 'x86_64'];
  const { sdkPath, swiftc, lipo } = ensureMacosTools();
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-macos-build-'));

  try {
    const commonMiniJson = path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'MiniJson.swift');
    const commonConfigMapValidators = path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'ConfigMapValidators.swift');
    const commonCdpClient = path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'CdpClient.swift');
    const commonLaunchGuard = path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'LaunchGuard.swift');
    const commonRuntimeChannels = path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'RuntimeChannels.swift');
    const commonInstallManifest = path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'InstallManifest.swift');
    const commonInstallerStrings = path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'InstallerStrings.swift');
    const watcherMain = path.join(ROOT_DIR, 'installer', 'macos', 'Watcher', 'main.swift');
    const setupMain = path.join(ROOT_DIR, 'installer', 'macos', 'Setup', 'main.swift');

    const watcherOut = path.join(stageDir, 'agy-prism-studio-watcher');
    compileUniversalSwift({
      swiftc,
      lipo,
      sdkPath,
      sources: [commonMiniJson, commonConfigMapValidators, commonCdpClient, commonLaunchGuard, commonRuntimeChannels, watcherMain],
      frameworks: ['AppKit'],
      outputPath: watcherOut,
      stageDir,
      name: 'watcher',
      arches: targetArches,
    });

    const setupOut = path.join(stageDir, 'AGY Prism Studio');
    compileUniversalSwift({
      swiftc,
      lipo,
      sdkPath,
      sources: [commonMiniJson, commonConfigMapValidators, commonCdpClient, commonLaunchGuard, commonRuntimeChannels, commonInstallManifest, commonInstallerStrings, setupMain],
      frameworks: ['Cocoa'],
      outputPath: setupOut,
      stageDir,
      name: 'setup',
      arches: targetArches,
    });

    const stagedApp = path.join(stageDir, 'AGY Prism Studio.app');
    const contentsDir = path.join(stagedApp, 'Contents');
    const macosDir = path.join(contentsDir, 'MacOS');
    const resourcesDir = path.join(contentsDir, 'Resources');
    const payloadDir = path.join(resourcesDir, 'payload');

    fs.mkdirSync(macosDir, { recursive: true });
    fs.mkdirSync(payloadDir, { recursive: true });

    fs.writeFileSync(path.join(contentsDir, 'Info.plist'), generateInfoPlist(version), 'utf8');
    fs.writeFileSync(path.join(contentsDir, 'PkgInfo'), 'APPL????', 'ascii');

    fs.copyFileSync(setupOut, path.join(macosDir, 'AGY Prism Studio'));
    fs.chmodSync(path.join(macosDir, 'AGY Prism Studio'), 0o755);
    fs.copyFileSync(watcherOut, path.join(macosDir, 'agy-prism-studio-watcher'));
    fs.chmodSync(path.join(macosDir, 'agy-prism-studio-watcher'), 0o755);

    generateIcnsFile(path.join(resourcesDir, 'AppIcon.icns'), stageDir);

    const manifest = createManifest();
    const manifestJson = JSON.stringify(manifest) + '\n';
    const activeConfigFile = resolveActiveConfigFile(configPath);

    const topEntries = [
      { name: 'manifest.json', data: Buffer.from(manifestJson, 'utf8') },
      { name: 'style.css', data: Buffer.from(cdp.readCss(), 'utf8') },
      { name: 'config.json', data: fs.readFileSync(activeConfigFile) },
      ...manifest.parts.map((part) => ({
        name: part,
        data: Buffer.from(cdp.prepareRuntimePart(part, fs.readFileSync(path.join(ROOT_DIR, part), 'utf8')), 'utf8'),
      })),
      ...collectOptionalOmniTopEntries(),
    ];
    const nativeEntries = collectNativePluginEntries(activeConfigFile);
    const installManifestPayload = createInstallManifestPayload({
      version,
      installEntries: topEntries,
      pluginEntries: nativeEntries,
    });
    const payloadEntries = [
      ...topEntries,
      { name: INSTALL_MANIFEST_FILENAME, data: installManifestPayload.buffer },
      ...nativeEntries,
    ];

    for (const entry of payloadEntries) {
      const dest = path.join(payloadDir, entry.name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.data);
    }

    execFileSync('codesign', ['--force', '--sign', '-', path.join(macosDir, 'agy-prism-studio-watcher')], { stdio: 'inherit' });
    execFileSync('codesign', ['--force', '--sign', '-', path.join(macosDir, 'AGY Prism Studio')], { stdio: 'inherit' });
    execFileSync('codesign', ['--force', '--sign', '-', stagedApp], { stdio: 'inherit' });

    if (fs.existsSync(appOut)) {
      fs.rmSync(appOut, { recursive: true, force: true });
    }
    fs.mkdirSync(path.dirname(appOut), { recursive: true });
    execFileSync('ditto', [stagedApp, appOut], { stdio: 'inherit' });

    let dmgSizeBytes = 0;
    if (createDmg) {
      const dmgStage = path.join(stageDir, 'dmg-stage');
      fs.mkdirSync(dmgStage, { recursive: true });
      execFileSync('ditto', [stagedApp, path.join(dmgStage, 'AGY Prism Studio.app')], { stdio: 'inherit' });
      fs.symlinkSync('/Applications', path.join(dmgStage, 'Applications'));

      const tempDmg = path.join(stageDir, 'out.dmg');
      createDmgWithRetry(dmgStage, tempDmg);
      fs.mkdirSync(path.dirname(dmgOut), { recursive: true });
      fs.copyFileSync(tempDmg, dmgOut);
      dmgSizeBytes = fs.statSync(dmgOut).size;
    }

    return {
      appOut,
      dmgOut: createDmg ? dmgOut : null,
      appSizeBytes: dirSizeBytes(appOut),
      dmgSizeBytes,
      watcherSizeBytes: fs.statSync(watcherOut).size,
      fileCount: payloadEntries.length,
      arches: targetArches,
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  let dmgOut = path.join(ROOT_DIR, 'AGY-Prism-Studio-macOS-universal.dmg');
  let appOut = path.join(ROOT_DIR, 'AGY Prism Studio.app');
  let createDmg = true;
  let version = cdp.PLUGIN_VERSION;
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--out' || args[i] === '-o' || args[i] === '--dmg') && i + 1 < args.length) {
      dmgOut = path.resolve(args[++i]);
    } else if (args[i] === '--app-out' && i + 1 < args.length) {
      appOut = path.resolve(args[++i]);
    } else if (args[i] === '--version' && i + 1 < args.length) {
      version = args[++i];
    } else if (args[i] === '--no-dmg') {
      createDmg = false;
    }
  }
  const res = buildMacosApp({ appOut, dmgOut, createDmg, version });
  const dmgMsg = res.dmgOut
    ? `, DMG ${(res.dmgSizeBytes / 1024).toFixed(1)} KB (${res.dmgOut})`
    : '';
  console.log(
    `[✓] Built ${res.appOut} (${(res.appSizeBytes / 1024).toFixed(1)} KB; ` +
    `${res.fileCount} payload files${dmgMsg})`
  );
}

export {
  generateInfoPlist,
  detectSupportedSwiftArches,
  buildMacosApp,
};
