// Law 14: 3-Platform Parity Gate (Node .cjs <-> Windows C# <-> macOS Swift)
// Automatically catches config schema, runtime channel, install manifest, and native build-graph drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const manifestMod = require(path.join(ROOT, 'src', 'platform', 'install-manifest.cjs'));

function extractQuotedStrings(src, re, label) {
  const m = src.match(re);
  assert.ok(m, `Missing ${label}`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

test('Law 14a: 3-Platform Config Schema parity (schema.cjs <-> CdpClient.cs <-> CdpClient.swift)', () => {
  const schema = cdp.CONFIG_SCHEMA;
  const allSchemaKeys = Object.keys(schema).sort();
  const canonicalLangs = [...schema.language.values];
  const autoOnOff = ['auto', 'on', 'off'];
  const onOff = ['on', 'off'];
  const expandSpec = (spec) => (spec === 'L' ? canonicalLangs : spec === 'A' ? autoOnOff : spec === 'O' ? onOff : spec.split(','));

  const expectedStrictOn = Object.entries(schema).filter(([, s]) => s.stringBoolMode === 'strictOn').map(([k]) => k).sort();
  const expectedNotOff = Object.entries(schema).filter(([, s]) => s.stringBoolMode === 'notOff').map(([k]) => k).sort();
  const expectedBoolToOnOff = Object.entries(schema).filter(([, s]) => s.coerceBoolToOnOff).map(([k]) => k).sort();

  const verifyNative = (label, src, p) => {
    for (const k of allSchemaKeys) {
      assert.ok(src.includes(`"${k}"`), `${label} missing schema key "${k}"`);
    }
    const enumBlock = src.match(p.enumBlock);
    assert.ok(enumBlock, `${label} missing enum schema table`);
    const defaults = {};
    const validators = {};
    for (const row of enumBlock[1].matchAll(p.enumRow)) {
      const [, k, defVal, spec] = row;
      assert.equal(Object.prototype.hasOwnProperty.call(defaults, k), false, `${label} duplicate enum key "${k}"`);
      defaults[k] = defVal;
      validators[k] = expandSpec(spec);
    }
    for (const k of extractQuotedStrings(src, p.boolTrue, `${label} boolTrue`)) {
      defaults[k] = true;
      validators[k] = 'boolean';
    }
    for (const k of extractQuotedStrings(src, p.boolFalse, `${label} boolFalse`)) {
      defaults[k] = false;
      validators[k] = 'boolean';
    }
    for (const k of extractQuotedStrings(src, p.strKeys, `${label} strKeys`)) {
      defaults[k] = '';
      validators[k] = 'string';
    }
    assert.match(src, p.pollDefault, `${label} must default pollIntervalMs to 2500`);
    defaults.pollIntervalMs = 2500;
    assert.match(src, p.effortMemoryMapDefault, `${label} must default effortMemoryMap to {}`);
    defaults.effortMemoryMap = {};

    assert.deepEqual(defaults, cdp.DEFAULT_CONFIG, `${label} defaults drifted from src/config/schema.cjs`);
    assert.deepEqual(validators, cdp.VALIDATORS, `${label} validators drifted from src/config/schema.cjs`);
    assert.deepEqual(extractQuotedStrings(src, p.strictOn, `${label} strictOn`).sort(), expectedStrictOn, `${label} strictOn drifted`);
    assert.deepEqual(extractQuotedStrings(src, p.notOff, `${label} notOff`).sort(), expectedNotOff, `${label} notOff drifted`);
    assert.deepEqual(extractQuotedStrings(src, p.boolToOnOff, `${label} boolToOnOff`).sort(), expectedBoolToOnOff, `${label} boolToOnOff drifted`);
  };

  const cdpCs = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  verifyNative('installer/common/CdpClient.cs', cdpCs, {
    enumBlock: /EnumSchemaSpecs\s*=\s*new\s+string\[,\]\s*\{([\s\S]*?)\n\s*\};/,
    enumRow: /\{\s*"([^"]+)",\s*"([^"]*)",\s*"([^"]+)"\s*\}/g,
    boolTrue: /BoolSchemaDefaultTrueKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    boolFalse: /BoolSchemaDefaultFalseKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    strKeys: /StringSchemaKeys\s*=\s*new\s+string\[\]\s*\{([^}]*)\}/,
    pollDefault: /d\["pollIntervalMs"\]\s*=\s*2500L;/,
    effortMemoryMapDefault: /d\["effortMemoryMap"\]\s*=\s*new\s+Dictionary<string,\s*object>\(StringComparer\.Ordinal\);/,
    strictOn: /StrictOnBoolKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    notOff: /NotOffBoolKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    boolToOnOff: /BoolToOnOffKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
  });

  const cdpSwift = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');
  verifyNative('installer/macos/Common/CdpClient.swift', cdpSwift, {
    enumBlock: /enumSchemaSpecs:\s*\[\(String,\s*String,\s*String\)\]\s*=\s*\[([\s\S]*?)\n\s*\]/,
    enumRow: /\(\s*"([^"]+)",\s*"([^"]*)",\s*"([^"]+)"\s*\)/g,
    boolTrue: /boolSchemaDefaultTrueKeys\s*=\s*\[([^\]]+)\]/,
    boolFalse: /boolSchemaDefaultFalseKeys\s*=\s*\[([^\]]+)\]/,
    strKeys: /stringSchemaKeys(?:\s*:\s*\[String\])?\s*=\s*\[([^\]]*)\]/,
    pollDefault: /d\["pollIntervalMs"\]\s*=\s*\.int\(2500\)/,
    effortMemoryMapDefault: /d\["effortMemoryMap"\]\s*=\s*\.object\(\[:\]\)/,
    strictOn: /strictOnBoolKeys\s*=\s*\[([^\]]+)\]/,
    notOff: /notOffBoolKeys\s*=\s*\[([^\]]+)\]/,
    boolToOnOff: /for k in \[([^\]]+)\] \{\s*\n\s*if let v = out\[k\], case \.bool/,
  });
});

test('Law 14b: 3-Platform Runtime Channels parity (registry.cjs <-> RuntimeChannels.cs <-> RuntimeChannels.swift)', () => {
  const expectedRuntimeIds = [...cdp.RUNTIME_TIER_CHANNEL_IDS].sort();
  assert.ok(expectedRuntimeIds.length >= 5, `Expected >= 5 runtime-tier channels, got ${expectedRuntimeIds.length}`);

  const csSrc = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'RuntimeChannels.cs'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Common', 'RuntimeChannels.swift'), 'utf8');

  const csIds = extractQuotedStrings(csSrc, /ChannelIds\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/, 'RuntimeChannels.cs ChannelIds').sort();
  const swiftIds = extractQuotedStrings(swiftSrc, /channelIds:\s*\[String\]\s*=\s*\[([^\]]+)\]/, 'RuntimeChannels.swift channelIds').sort();

  assert.deepEqual(csIds, expectedRuntimeIds, 'RuntimeChannels.cs ChannelIds must match CHANNEL_REGISTRY runtime-tier channels');
  assert.deepEqual(swiftIds, expectedRuntimeIds, 'RuntimeChannels.swift channelIds must match CHANNEL_REGISTRY runtime-tier channels');

  for (const id of expectedRuntimeIds) {
    assert.ok(
      csSrc.includes(`string.Equals(channelId, "${id}", StringComparison.Ordinal)`),
      `RuntimeChannels.cs missing ShouldEnable gating handler for "${id}"`
    );
    assert.ok(swiftSrc.includes(`case "${id}":`), `RuntimeChannels.swift missing gating case for "${id}"`);
  }

  // motionLevel enum in schema.cjs has no "minimal" value; native watchers must stay aligned with Node registry.cjs
  assert.equal(cdp.CONFIG_SCHEMA.motionLevel.values.includes('minimal'), false);
  assert.equal(csSrc.includes('"minimal"'), false, 'RuntimeChannels.cs must not diverge from schema.cjs with stale motionLevel="minimal"');
  assert.equal(swiftSrc.includes('"minimal"'), false, 'RuntimeChannels.swift must not diverge from schema.cjs with stale motionLevel="minimal"');
});

test('Law 14c: 3-Platform Install Manifest parity (install-manifest.cjs <-> InstallManifest.cs <-> InstallManifest.swift)', () => {
  const csSrc = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'InstallManifest.cs'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Common', 'InstallManifest.swift'), 'utf8');

  const expectedProtected = [...manifestMod.PROTECTED_USER_PATHS];
  const expectedUserAssets = [...manifestMod.USER_OWNED_ASSET_PATHS];
  const expectedPurge = [...manifestMod.PURGE_DATA_FILES];

  assert.deepEqual(
    extractQuotedStrings(csSrc, /DefaultProtectedUserPaths\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/, 'InstallManifest.cs DefaultProtectedUserPaths'),
    expectedProtected,
    'InstallManifest.cs DefaultProtectedUserPaths must match src/platform/install-manifest.cjs PROTECTED_USER_PATHS'
  );
  assert.deepEqual(
    extractQuotedStrings(swiftSrc, /defaultProtectedUserPaths:\s*\[String\]\s*=\s*\[([^\]]+)\]/, 'InstallManifest.swift defaultProtectedUserPaths'),
    expectedProtected,
    'InstallManifest.swift defaultProtectedUserPaths must match src/platform/install-manifest.cjs PROTECTED_USER_PATHS'
  );

  assert.deepEqual(
    extractQuotedStrings(csSrc, /UserOwnedAssetPaths\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/, 'InstallManifest.cs UserOwnedAssetPaths'),
    expectedUserAssets,
    'InstallManifest.cs UserOwnedAssetPaths must match src/platform/install-manifest.cjs USER_OWNED_ASSET_PATHS'
  );
  assert.deepEqual(
    extractQuotedStrings(swiftSrc, /userOwnedAssetPaths:\s*\[String\]\s*=\s*\[([^\]]+)\]/, 'InstallManifest.swift userOwnedAssetPaths'),
    expectedUserAssets,
    'InstallManifest.swift userOwnedAssetPaths must match src/platform/install-manifest.cjs USER_OWNED_ASSET_PATHS'
  );

  assert.deepEqual(
    extractQuotedStrings(csSrc, /DefaultPurgeDataFiles\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/, 'InstallManifest.cs DefaultPurgeDataFiles'),
    expectedPurge,
    'InstallManifest.cs DefaultPurgeDataFiles must match src/platform/install-manifest.cjs PURGE_DATA_FILES'
  );
  assert.deepEqual(
    extractQuotedStrings(swiftSrc, /defaultPurgeDataFiles:\s*\[String\]\s*=\s*\[([^\]]+)\]/, 'InstallManifest.swift defaultPurgeDataFiles'),
    expectedPurge,
    'InstallManifest.swift defaultPurgeDataFiles must match src/platform/install-manifest.cjs PURGE_DATA_FILES'
  );
});

test('Law 14d: Native C# build/test compile graph, native-plugin packaging of all CHANNEL_REGISTRY files & macOS Swift LaunchGuard qualification', async () => {
  const buildInstallerSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'build-installer.mjs'), 'utf8');
  const watcherMatches = buildInstallerSrc.match(/commonWindowsLnkCodec/g) || [];
  assert.ok(watcherMatches.length >= 4, 'scripts/build-installer.mjs must declare and compile commonWindowsLnkCodec in both watcher and installer targets');

  // Dynamically scan ALL test/**/*.mjs files for csc compile lists passing CdpClient.cs (regardless of path.join arg style)
  const testFiles = [];
  const walkTests = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walkTests(abs);
      else if (ent.isFile() && ent.name.endsWith('.mjs')) testFiles.push(path.relative(ROOT, abs).replace(/\\/g, '/'));
    }
  };
  walkTests(path.join(ROOT, 'test'));
  const cdpCsArgRe = /^\s+path\.join\([^,\n]+,\s*(?:'installer',\s*'common',\s*'CdpClient\.cs'|'installer\/common\/CdpClient\.cs')\),\s*$/;
  const lnkCodecArgRe = /WindowsLnkCodec\.cs/;
  let checkedCscSites = 0;
  for (const rel of testFiles.sort()) {
    const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (cdpCsArgRe.test(lines[i])) {
        checkedCscSites += 1;
        const windowBlock = lines.slice(Math.max(0, i - 3), Math.min(lines.length, i + 8)).join('\n');
        assert.match(
          windowBlock,
          lnkCodecArgRe,
          `${rel}:${i + 1} passes CdpClient.cs to csc without companion WindowsLnkCodec.cs`
        );
      }
    }
  }
  assert.ok(checkedCscSites >= 19, `Expected >= 19 C# csc compile sites across test/**/*.mjs, found ${checkedCscSites}`);

  // Every file declared in CHANNEL_REGISTRY must be packaged by build-common.mjs collectNativePluginEntries()
  const { collectNativePluginEntries } = await import('../../scripts/build-common.mjs');
  const packagedEntries = new Set(collectNativePluginEntries(path.join(ROOT, 'config.example.json')).map((e) => e.name));
  const missingPackaged = [];
  for (const ch of cdp.CHANNEL_REGISTRY) {
    for (const relFile of ch.files) {
      const expectedEntry = `native-plugin/${relFile.replace(/\\/g, '/')}`;
      if (!packagedEntries.has(expectedEntry)) {
        missingPackaged.push(`${ch.id}: ${expectedEntry}`);
      }
    }
  }
  assert.deepEqual(
    missingPackaged,
    [],
    `CHANNEL_REGISTRY file(s) missing from collectNativePluginEntries():\n${missingPackaged.join('\n')}`
  );

  const watcherSwift = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Watcher', 'main.swift'), 'utf8');
  assert.equal(
    /(?<![A-Za-z0-9_.])isTempSandboxDir\s*\(/.test(watcherSwift),
    false,
    'installer/macos/Watcher/main.swift must qualify LaunchGuard.isTempSandboxDir(...)'
  );
});
