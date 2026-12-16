import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const { extractTargetCodeHash } = await import(path.join(ROOT, 'src', 'daemon', 'channel-coordinator.mjs'));
const { executePrismDockAction, handlePrismDockBinding } = await import(path.join(ROOT, 'src', 'daemon', 'prism-dock-rpc.mjs'));
const { RpcDispatcher } = await import(path.join(ROOT, 'src', 'daemon', 'rpc-dispatcher.mjs'));
const { createAiProfileStore } = await import(path.join(ROOT, 'vendor', 'prompt-suggester', 'ai-profile-store.mjs'));

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

function makeTmpDir(prefix = 'agy-prism-dock-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function readDockFiles() {
  const dir = path.join(ROOT, 'vendor', 'prism-dock');
  return fs.readdirSync(dir)
    .filter((name) => /\.(js|css)$/.test(name))
    .sort()
    .map((name) => ({ name, rel: `vendor/prism-dock/${name}`, text: fs.readFileSync(path.join(dir, name), 'utf8') }));
}

test('Ch20 prismDock builder: budget <= 288 KB, zero eval, 0 B when off, extractTargetCodeHash & mascot stage bundle', () => {
  const ch = cdp.findChannel('prismDock');
  assert.ok(ch, 'prismDock channel must be registered');
  assert.equal(ch.channelNumber, 20);
  assert.equal(ch.bindingConst, 'PRISM_DOCK_BINDING');
  assert.equal(cdp.PRISM_DOCK_BINDING, '__agPrismDockCall');

  assert.equal(cdp.shouldEnablePrismDock({ ...cdp.DEFAULT_CONFIG }), true);
  assert.equal(cdp.shouldEnablePrismDock({ ...cdp.DEFAULT_CONFIG, prismDock: 'off' }), false);
  assert.equal(cdp.buildPrismDockExpression({ ...cdp.DEFAULT_CONFIG, prismDock: 'off' }, { noDiskCache: true }), '');

  for (const locale of ['vi', 'en', 'auto']) {
    const expr = cdp.buildPrismDockExpression({ ...cdp.DEFAULT_CONFIG, language: locale }, { noDiskCache: true });
    const bytes = Buffer.byteLength(expr, 'utf8');
    assert.ok(bytes > 0 && bytes <= 288 * 1024, `Ch20 [${locale}] size ${bytes} B exceeds 288 KB`);
    assert.equal(/\beval\s*\(/.test(expr), false, `Ch20 [${locale}] must stay zero-eval`);
    const hash = extractTargetCodeHash(expr);
    assert.ok(typeof hash === 'string' && hash.length >= 4, `Ch20 [${locale}] must expose extractTargetCodeHash`);
  }

  const stageExpr = cdp.buildMascotStageBundleExpression({ rootDir: ROOT });
  assert.ok(stageExpr.length > 0, 'Lazy mascot stage bundle expression must build');
  assert.equal(/\beval\s*\(/.test(stageExpr), false, 'Lazy mascot stage bundle must stay zero-eval');
  assert.ok(stageExpr.includes('__agStarTavernStage') && stageExpr.includes('__agOctopathStageWebGL'), 'Stage bundle must wire Star Tavern / Octopath WebGL stage engine');
});

test('Prism Dock i18n & exposure contract: strictly vi+en, 0 CJK, 0 retired features, 0 Obsidian Prism leaks, 0 innerHTML/:has(', () => {
  const files = readDockFiles();
  assert.ok(files.length >= 20, 'Expected full Swiss Optical v3 dock file set');

  const daemonDockFiles = [
    'src/daemon/prism-dock-rpc.mjs',
    'src/daemon/prism-dock-actions.mjs',
    'src/daemon/prism-dock-reset.mjs',
    'src/daemon/dock-human-errors.mjs',
    'src/daemon/config-snapshot-service.mjs',
    'src/daemon/module-lifecycle-service.mjs',
  ].map((rel) => ({ rel, text: fs.readFileSync(path.join(ROOT, rel), 'utf8') }));

  const retiredRe = /\b(?:Obsidian Prism|dlc-store|addon-store|wallpaper-scene-engine|periodic-keyboard-3d|dock-dlc-errors|customAssets|uiFont|terminalFont|uiFontSize|updateChannel|checkForUpdates|codexFlow|sideStage|nativeSkin|promptEnhancer|sidePanelVtabs|visualAccents|mascotBond|hostI18n|xdg-open)\b/i;

  for (const f of [...files, ...daemonDockFiles]) {
    assert.equal(CJK_RE.test(f.text), false, `${f.rel} must contain 0 CJK characters`);
    assert.equal(retiredRe.test(f.text), false, `${f.rel} leaked retired/forbidden identifier`);
    if (f.rel.endsWith('.js')) {
      assert.equal(/\.(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(f.text), false, `${f.rel} must not write innerHTML/outerHTML/insertAdjacentHTML`);
    }
    if (f.rel.endsWith('.css')) {
      assert.equal(f.text.includes(':has('), false, `${f.rel} must contain 0 :has(`);
      assert.equal(/[^\x00-\x7f]/.test(f.text), false, `${f.rel} must be 100% ASCII`);
    }
  }

  // Load both en + vi packs and verify 100% key parity
  const enBox = { globalThis: null };
  enBox.globalThis = enBox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-en.js'), 'utf8'), enBox);
  const viBox = { globalThis: null };
  viBox.globalThis = viBox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-i18n-vi.js'), 'utf8'), viBox);
  const enDict = enBox.__agPrismDockI18n.packs.en;
  const viDict = viBox.__agPrismDockI18n.packs.vi;
  const enKeys = Object.keys(enDict).sort();
  const viKeys = Object.keys(viDict).sort();
  assert.ok(enKeys.length >= 400, `Expected rich bilingual dock dictionary, got ${enKeys.length} keys`);
  assert.deepEqual(viKeys, enKeys, 'dock-i18n-vi.js and dock-i18n-en.js must have identical key sets');
});

test('Prism Dock UI contracts: drag-resize 380-560, 1-6 shortcuts, fold preservation (#414), badge wrap (#445), linear zoom (#389), pinned vars (#358), no-drag (#323), host coexistence (#373), Windows relaunch (#35)', () => {
  const shellSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-shell.js'), 'utf8');
  const trigSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-host-trigger.js'), 'utf8');
  const layoutCss = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-layout.css'), 'utf8');
  const compCss = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-components.css'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-appearance.js'), 'utf8');
  const wpSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-wallpaper.js'), 'utf8');
  const sysSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-system.js'), 'utf8');

  assert.ok(trigSrc.includes('380') && trigSrc.includes('560'), 'Host trigger / resize handle must clamp dock width to 380-560px');
  assert.ok(shellSrc.includes("querySelectorAll?.('details')") && shellSrc.includes('opF.has(fKey'), 'Shell must preserve <details> fold state across sync (#414)');
  assert.ok(trigSrc.includes('--ag-dock-user-width') && trigSrc.includes('--dock-pin-inset') && trigSrc.includes('data-ag-dock-right-slot-yield'), 'Host trigger must publish pinned dock width/inset vars (#358)');
  assert.ok(layoutCss.includes('-webkit-app-region: no-drag') || shellSrc.includes('-webkit-app-region:no-drag'), 'Dock layout must enforce no-drag titlebar interaction (#323)');
  assert.ok(compCss.includes('flex-wrap') && (compCss.includes('overflow-wrap') || compCss.includes('word-break')), 'Component CSS must support stacked card badge wrapping (#445)');
  assert.ok(appSrc.includes('host') && (appSrc.includes('hostCoexist') || appSrc.includes('coexist') || appSrc.includes('hostTheme')), 'Appearance tab must show host palette coexistence hint (#373)');
  assert.ok(appSrc.includes('getZoomLevel') && appSrc.includes('dock-zoom-val') && appSrc.includes('100%'), 'Appearance tab must expose linear host zoom readout (#389/#390)');
  assert.ok(sysSrc.includes('autoPromptCdpRelaunch'), 'System tab must expose Windows CDP Relaunch Prompt switch (#35)');
});

test('Lean Ch9 Settings Dock Bridge (settings-panel.js): <= 8 KB, zero eval, #421 dialog click defer, safe export & localStorage cleanup', () => {
  const ch9Expr = cdp.buildSettingsChannelExpression({ noDiskCache: true });
  const ch9Bytes = Buffer.byteLength(ch9Expr, 'utf8');
  assert.ok(ch9Bytes > 0 && ch9Bytes <= 8192, `Ch9 settings bridge (${ch9Bytes} B) must stay <= 8,192 B`);
  assert.equal(/\beval\s*\(/.test(ch9Expr), false, 'Ch9 must stay zero-eval');

  const src = fs.readFileSync(path.join(ROOT, 'settings-panel.js'), 'utf8');
  assert.equal(CJK_RE.test(src), false, 'settings-panel.js must contain 0 CJK');
  assert.ok(src.includes('stopPropagation') && src.includes('setTimeout'), 'Ch9 bridge must preserve #421 stopPropagation + 0ms defer');

  let openArg = null;
  const timers = [];
  const makeNode = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    attrs: {},
    children: [],
    parentNode: null,
    parentElement: null,
    listeners: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(child) { child.parentNode = this; child.parentElement = this; this.children.push(child); return child; },
    insertBefore(child) { return this.appendChild(child); },
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
    closest(sel) {
      if (sel === '[role="dialog"]' && this.attrs.role === 'dialog') return this;
      return this.parentNode?.closest?.(sel) || null;
    },
    remove() { this.removed = true; },
    querySelector(sel) {
      for (const c of this.children) {
        if (sel === '[data-ag-prism-open-dock-btn]' && c.attrs['data-ag-prism-open-dock-btn'] === '1') return c;
        if (sel === '[data-prism-anchor="appearance"]' && c.attrs['data-prism-anchor'] === 'appearance') return c;
        if (sel === 'p' && c.tagName === 'P') return c;
        if (sel === 'button' && c.tagName === 'BUTTON') return c;
        const hit = c.querySelector?.(sel);
        if (hit) return hit;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (sel === '[role="dialog"]' && c.attrs.role === 'dialog') out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  });
  const docRoot = makeNode('html');
  const dialog = makeNode('div');
  dialog.setAttribute('role', 'dialog');
  const anchor = makeNode('div');
  anchor.setAttribute('data-prism-anchor', 'appearance');
  dialog.appendChild(anchor);
  docRoot.appendChild(dialog);
  const head = makeNode('head');
  const byId = new Map();
  const sb = {
    window: null,
    globalThis: null,
    document: {
      head,
      documentElement: docRoot,
      getElementById: (id) => byId.get(id) || null,
      createElement: (tag) => {
        const n = makeNode(tag);
        let _id = '';
        Object.defineProperty(n, 'id', {
          get: () => _id,
          set: (v) => { _id = String(v); if (_id) byId.set(_id, n); },
        });
        return n;
      },
      querySelector: (sel) => docRoot.querySelector(sel),
      querySelectorAll: (sel) => docRoot.querySelectorAll(sel),
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    __agPrismDock: { open: (arg) => { openArg = arg; } },
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(src, sb);

  const api = sb.__agPrismSettingsPanel;
  assert.ok(api && typeof api.mountOrSyncSettingsSection === 'function');
  const exported = api.buildSanitizedConfigExport({ palette: 'obsidian', apiKey: 'secret-123' });
  assert.equal(exported.schema, 'agy-prism-studio-config-v1');
  assert.equal(exported.settings.palette, 'obsidian');
  assert.equal(exported.settings.apiKey, undefined);

  // clearPrismLocalStorage works even on mock stores without getItem
  const removedKeys = [];
  api.clearPrismLocalStorage({
    length: 2,
    key: (i) => (i === 0 ? 'ag-prism:trajRollup.v1:abc' : 'unrelated-key'),
    removeItem: (k) => removedKeys.push(k),
  });
  assert.ok(removedKeys.includes('ag-prism:config') && removedKeys.includes('ag-prism:trajRollup.v1:abc'));
  assert.equal(removedKeys.includes('unrelated-key'), false);

  // Mount bridge inside [role="dialog"] and verify click stops propagation & defers open by 0ms (#421)
  const mounted = api.mountOrSyncSettingsSection({ document: sb.document, lang: 'vi' });
  assert.equal(mounted.mounted, true);
  assert.equal(mounted.locale, 'vi');
  const sec = byId.get('ag-cs-settings-sec');
  const btn = sec.querySelector('[data-ag-prism-open-dock-btn]');
  assert.ok(btn, 'Lean Ch9 bridge must render open-dock button');
  let stopped = false;
  btn.listeners.click[0]({ stopPropagation: () => { stopped = true; } });
  assert.equal(stopped, true, '#421 click must call stopPropagation');
  assert.equal(openArg, null, '#421 open must defer to next tick inside [role="dialog"]');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 0);
  timers[0].fn();
  assert.equal(openArg?.tab, 'appearance');
});

test('Prism Dock daemon RPCs: config-patch, dock-set-width, modules lifecycle, snapshots, export/import/reset, AI profiles, module-overhead, i18n-pack & platform guard', async () => {
  const tmpDir = makeTmpDir();
  try {
    let cfg = { ...cdp.DEFAULT_CONFIG };
    let refreshCount = 0;
    const aiStore = createAiProfileStore({ configPath: path.join(tmpDir, 'ai-profiles.json') });
    const ctx = {
      baseDir: tmpDir,
      configDir: tmpDir,
      readConfig: () => ({ ...cfg }),
      writeConfig: (next) => { cfg = { ...next }; },
      broadcastConfigRefresh: async () => { refreshCount += 1; },
      aiProfileStore: aiStore,
    };

    // get-state
    const st = await executePrismDockAction('get-state', {}, ctx);
    assert.equal(st.ok, true);
    assert.equal(st.config.palette, cfg.palette);

    // config-patch with new Prism Dock keys + Windows relaunch boolean
    const patched = await executePrismDockAction('config-patch', {
      patch: { prismDockPinned: true, dockWidthPx: 460, hiddenDockTabs: 'wallpaper', autoPromptCdpRelaunch: false },
    }, ctx);
    assert.equal(patched.ok, true);
    assert.equal(cfg.prismDockPinned, true);
    assert.equal(cfg.dockWidthPx, 460);
    assert.equal(cfg.hiddenDockTabs, 'wallpaper');
    assert.equal(cfg.autoPromptCdpRelaunch, false);
    assert.ok(refreshCount >= 1);

    // dock-set-width clamping
    const widthRes = await executePrismDockAction('dock-set-width', { widthPx: 999 }, ctx);
    assert.equal(widthRes.ok, true);
    assert.equal(widthRes.dockWidthPx, 560);
    assert.equal(cfg.dockWidthPx, 560);

    // modules catalog + disable + undo
    const cat = await executePrismDockAction('modules-catalog', {}, ctx);
    assert.equal(cat.ok, true);
    assert.ok(Array.isArray(cat.modules) && cat.modules.some((m) => m.id === 'mascot'));
    const dis = await executePrismDockAction('module-disable', { moduleId: 'mascot' }, ctx);
    assert.equal(dis.ok, true);
    assert.equal(dis.config.mascot, 'off');
    assert.ok(typeof dis.undoToken === 'string' && dis.undoToken.length > 0);
    const undo = await executePrismDockAction('module-undo', { undoToken: dis.undoToken }, ctx);
    assert.equal(undo.ok, true);
    assert.notEqual(undo.config.mascot, 'off');

    // snapshots create / list / diff / restore
    const snap = await executePrismDockAction('snapshot-create', { name: 'baseline' }, ctx);
    assert.equal(snap.ok, true);
    const snapList = await executePrismDockAction('snapshot-list', {}, ctx);
    assert.equal(snapList.ok, true);
    assert.ok(snapList.snapshots.length >= 1);
    await executePrismDockAction('config-patch', { patch: { palette: 'warm' } }, ctx);
    const diff = await executePrismDockAction('snapshot-diff', { id: snap.snapshot.id }, ctx);
    assert.equal(diff.ok, true);
    assert.ok(Array.isArray(diff.diff?.changed) && diff.diff.changed.some((c) => c.key === 'palette'));
    const restored = await executePrismDockAction('snapshot-restore', { id: snap.snapshot.id }, ctx);
    assert.equal(restored.ok, true);
    assert.equal(restored.config.palette, cdp.DEFAULT_CONFIG.palette);

    // config-export + config-import + config-reset
    const exp = await executePrismDockAction('config-export', { writeFile: false }, ctx);
    assert.equal(exp.ok, true);
    assert.equal(exp.schema, 'agy-prism-studio-config-v1');
    const imp = await executePrismDockAction('config-import', {
      config: { palette: 'warm' },
    }, ctx);
    assert.equal(imp.ok, true);
    assert.equal(cfg.palette, 'warm');
    const rst = await executePrismDockAction('config-reset', {}, ctx);
    assert.equal(rst.ok, true);
    assert.equal(cfg.palette, cdp.DEFAULT_CONFIG.palette);

    // LLM profile CRUD + undo delete
    const llm0 = await executePrismDockAction('llm-state', {}, ctx);
    assert.equal(llm0.ok, true);
    const saved = await executePrismDockAction('llm-save-profile', {
      profile: { name: 'Local Test', provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'gpt-4o-mini', apiKey: 'sk-test-12345678' },
    }, ctx);
    assert.equal(saved.ok, true);
    assert.ok(saved.id);
    const del = await executePrismDockAction('llm-delete-profile', { id: saved.id }, ctx);
    assert.equal(del.ok, true);
    assert.ok(del.undoToken);
    const undoDel = await executePrismDockAction('llm-undo-delete', { undoToken: del.undoToken }, ctx);
    assert.equal(undoDel.ok, true);
    assert.ok(undoDel.profiles.some((p) => p.id === saved.id));

    // module-overhead & dock-i18n-pack
    const ov = await executePrismDockAction('module-overhead', {}, ctx);
    assert.equal(ov.ok, true);
    assert.equal(ov.modules.length, 6);
    const packVi = await executePrismDockAction('dock-i18n-pack', { lang: 'vi' }, ctx);
    assert.equal(packVi.ok, true);
    assert.equal(packVi.lang, 'vi');
    assert.ok(Object.keys(packVi.dict).length >= 400);

    // open-archive-dir: Windows & macOS allowed, Linux rejected
    const archDir = path.join(tmpDir, 'archives');
    const calls = [];
    const execStub = (cmd, args, opts, cb) => { calls.push({ cmd, args }); cb(null); };
    const winRes = await executePrismDockAction('open-archive-dir', {}, { ...ctx, archiveDir: archDir, platform: 'win32', execFileImpl: execStub });
    assert.equal(winRes.ok, true);
    assert.equal(calls.at(-1).cmd, 'explorer.exe');
    const macRes = await executePrismDockAction('open-archive-dir', {}, { ...ctx, archiveDir: archDir, platform: 'darwin', execFileImpl: execStub });
    assert.equal(macRes.ok, true);
    assert.equal(calls.at(-1).cmd, 'open');
    const linuxRes = await executePrismDockAction('open-archive-dir', {}, { ...ctx, archiveDir: archDir, platform: 'linux', execFileImpl: execStub });
    assert.equal(linuxRes.ok, false);

    // host-bridge-open-settings & mascot-stage-open
    const hb = await executePrismDockAction('host-bridge-open-settings', {}, {
      ...ctx,
      evaluateInHost: async () => ({ ok: true, method: 'selector', fallbackToNative: false }),
    });
    assert.equal(hb.ok, true);
    const ms = await executePrismDockAction('mascot-stage-open', {}, {
      ...ctx,
      baseDir: ROOT,
      evaluateInHost: async (expr) => ({ ok: expr.includes('__agStarTavernStage'), injected: true, hasStageEngine: true }),
    });
    assert.equal(ms.ok, true);

    // Unknown action returns structured human error
    const unk = await executePrismDockAction('dlc-install-anything', {}, ctx);
    assert.equal(unk.ok, false);
    assert.ok(unk.humanError && typeof unk.humanError.message === 'string');

    // handlePrismDockBinding resolves request id on trusted host context
    const evals = [];
    const fakeEntry = { sidebarDocument: 1, contextFrames: new Map([[7, 'main']]), session: {} };
    await handlePrismDockBinding(
      { getCdp: () => ({ readConfig: () => ({ ...cfg }), CONFIG_PATH: path.join(tmpDir, 'config.json') }) },
      fakeEntry,
      JSON.stringify({ id: 42, action: 'dock-i18n-pack', payload: { lang: 'en' } }),
      7,
      {
        isTrustedHostContext: () => true,
        resolveTrustedBroadcastContextId: () => ({ ok: true, contextId: 7 }),
        sendFireAndForgetEval: async (_s, expr) => { evals.push(expr); },
      }
    );
    assert.equal(evals.length, 1);
    assert.ok(evals[0].includes('__agPrismDockResolve(42'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Prism Dock teardown: PRISM_DOCK_REMOVE_EXPRESSION & REMOVE_EXPRESSION clean host DOM, attributes & globals', () => {
  assert.ok(cdp.PRISM_DOCK_REMOVE_EXPRESSION.includes('__agPrismDock'));
  assert.ok(cdp.PRISM_DOCK_REMOVE_EXPRESSION.includes('data-ag-dock-sheet-yield'));
  assert.ok(cdp.PRISM_DOCK_REMOVE_EXPRESSION.includes('data-ag-dock-right-slot-yield'));
  assert.ok(cdp.PRISM_DOCK_REMOVE_EXPRESSION.includes('--ag-dock-user-width'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('__agPrismDock'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('ag-prism-settings-bridge-css'));
});

test('Prism Dock wallpaper hydration extracts nested config.mediaUrl and pushes applyConfig to live wallpaper client', () => {
  const storeMod = require(path.join(ROOT, 'vendor', 'prism-dock', 'dock-store.js'));
  const st = storeMod.createDockStore();
  const mediaUrl = 'http://127.0.0.1:55490/wallpaper/abc123/2';
  const next = st.setWallpaperState({
    ok: true,
    serverRunning: true,
    config: {
      enabled: true,
      mediaPath: '/Users/test/wall.jpg',
      mediaType: 'image',
      mediaUrl,
      opacity: 0.42,
      blurPx: 6,
      dimOverlay: 0.35,
      convOverlay: null,
      fit: 'cover',
      pauseOnBlur: true,
    },
  });
  assert.equal(next.mediaUrl, mediaUrl, 'dock-store must preserve mediaUrl nested inside r.config');
  assert.equal(next.config.enabled, true);
  assert.equal(next.serverRunning, true);

  // Partial optics patch keeps active mediaUrl
  const patched = st.setWallpaperState({ config: { opacity: 0.55 } });
  assert.equal(patched.mediaUrl, mediaUrl);
  assert.equal(patched.config.opacity, 0.55);

  // Clear/disable clears stale mediaUrl
  const cleared = st.setWallpaperState({
    ok: true,
    serverRunning: false,
    config: { enabled: false, mediaPath: '', mediaType: '', mediaUrl: '' },
  });
  assert.equal(cleared.mediaUrl, '');
  assert.equal(cleared.config.enabled, false);

  // Static check: dock-tab-wallpaper pushes applyConfig and previewVisualVars to __agPrismWallpaper
  const wpTabSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'prism-dock', 'dock-tab-wallpaper.js'), 'utf8');
  assert.ok(wpTabSrc.includes('cl.applyConfig(src)'), 'dock-tab-wallpaper must sync config into live __agPrismWallpaper client');
  assert.ok(wpTabSrc.includes('previewVisualVars'), 'dock-tab-wallpaper sliders must drive live previewVisualVars');
});

test('RpcDispatcher __agPrismSetting binding resolves __agPrismSettingResolve to prevent 15s Prism Dock rpc_timeout', async () => {
  let cfg = { ...cdp.DEFAULT_CONFIG };
  let broadcastCount = 0;
  const evalExprs = [];
  const fakeEntry = {
    mainFrameId: 'frame-main',
    hasFrameTree: true,
    sidebarHostVerified: true,
    sidebarDocument: 1,
    sidebarVerifiedDocument: 1,
    sidebarHostContextId: 9,
    contextFrames: new Map([[9, { frameId: 'frame-main', isDefault: true, type: 'default', docGen: 1 }]]),
    pendingAckEpoch: 0,
    session: {
      closed: false,
      send: async (method, params) => {
        if (method === 'Runtime.evaluate') evalExprs.push(String(params?.expression || ''));
        return { result: { value: true } };
      },
    },
  };
  let failNext = false;
  const rpc = new RpcDispatcher({
    getCdp: () => ({ SETTING_BINDING: '__agPrismSetting', readConfig: () => ({ ...cfg }) }),
    channelOrchestrator: {
      updateConfigBatchWithResult: (patch) => {
        if (failNext) return { ok: false, config: { ...cfg }, error: 'config_write_failed' };
        cfg = { ...cfg, ...patch };
        return { ok: true, config: { ...cfg } };
      },
    },
    invokeBroadcastConfigRefresh: async () => { broadcastCount += 1; },
  });

  // 1) Single-key setting call with id resolves immediately
  await rpc.handleBindingCall(fakeEntry, {
    name: '__agPrismSetting',
    payload: JSON.stringify({ id: 11, clientEpoch: 3, key: 'prismDockPinned', value: true }),
    executionContextId: 9,
  });
  assert.equal(cfg.prismDockPinned, true);
  assert.equal(fakeEntry.pendingAckEpoch, 3);
  assert.equal(broadcastCount, 1);
  assert.equal(evalExprs.length, 1);
  assert.ok(evalExprs[0].startsWith('window.__agPrismSettingResolve?.(11,'));
  assert.ok(evalExprs[0].includes('"ok":true'));

  // 2) Batch patch call with id resolves immediately
  await rpc.handleBindingCall(fakeEntry, {
    name: '__agPrismSetting',
    payload: JSON.stringify({ id: 12, clientEpoch: 4, action: 'patch-batch', entries: { palette: 'warm' } }),
    executionContextId: 9,
  });
  assert.equal(cfg.palette, 'warm');
  assert.equal(fakeEntry.pendingAckEpoch, 4);
  assert.equal(evalExprs.length, 2);
  assert.ok(evalExprs[1].startsWith('window.__agPrismSettingResolve?.(12,'));

  // 3) Failed write still resolves immediately with ok:false instead of hanging 15s
  failNext = true;
  await rpc.handleBindingCall(fakeEntry, {
    name: '__agPrismSetting',
    payload: JSON.stringify({ id: 13, clientEpoch: 5, key: 'palette', value: 'host' }),
    executionContextId: 9,
  });
  assert.equal(evalExprs.length, 3);
  assert.ok(evalExprs[2].startsWith('window.__agPrismSettingResolve?.(13,'));
  assert.ok(evalExprs[2].includes('"ok":false'));

  // 4) Legacy fire-and-forget call without id skips __agPrismSettingResolve
  failNext = false;
  await rpc.handleBindingCall(fakeEntry, {
    name: '__agPrismSetting',
    payload: JSON.stringify({ key: 'palette', value: 'obsidian' }),
    executionContextId: 9,
  });
  assert.equal(cfg.palette, 'obsidian');
  assert.equal(evalExprs.length, 3);
});
