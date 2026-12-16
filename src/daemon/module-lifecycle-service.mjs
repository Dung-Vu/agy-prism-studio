// AGY Prism Studio -- Optional Dock module lifecycle service (wallpaper/mascot/ai + embedded modules, 20s undo, 0 DLC)
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import schema from '../config/schema.cjs';
import {
  assertNotSymlinkSync as noSym,
  hasSymlinkSegment as hasSymSeg,
  isPathWithinRoot as inRoot,
  writeFileAtomicSync as writeAtomic,
} from './fs-atomic.mjs';
import { MODULE_MEMORY_FILENAME as MEM_FILE, createSnapshot } from './config-snapshot-service.mjs';

export const ALLOWED_DOCK_MODULES = Object.freeze(['wallpaper', 'mascot', 'ai']);
export const PROTECTED_CORE_MODULES = Object.freeze(['appearance', 'workspace', 'system']);

const EMBEDDED_MODULES = Object.freeze({
  telemetry: Object.freeze({ configKey: 'telemetryModule', onValue: 'auto', offValue: 'off', tags: ['runtime'] }),
  effortSlider: Object.freeze({ configKey: 'effortSliderModule', onValue: 'auto', offValue: 'off', tags: ['runtime'] }),
  periodicModelPicker: Object.freeze({ configKey: 'periodicModelPicker', onValue: 'standard', offValue: 'off', tags: ['studio'] }),
  inlineDiff: Object.freeze({ configKey: 'inlineDiffModule', onValue: 'on', offValue: 'off', tags: ['core'] }),
  omni: Object.freeze({ configKey: 'omniModule', onValue: 'on', offValue: 'off', tags: ['core'] }),
  contextMenu: Object.freeze({ configKey: 'contextMenu', onValue: true, offValue: false, tags: ['runtime'] }),
  projectPartitions: Object.freeze({ configKey: 'projectPartitions', onValue: 'on', offValue: 'off', tags: ['addon'] }),
  sidebarStudio: Object.freeze({ configKey: 'sidebarStudio', onValue: 'on', offValue: 'off', beta: true, tags: ['beta'] }),
  contextGuard: Object.freeze({ configKey: 'contextGuard', onValue: 'on', offValue: 'off', tags: ['addon'] }),
  composerDrafts: Object.freeze({ configKey: 'composerDrafts', onValue: 'on', offValue: 'off', tags: ['addon'] }),
});

export const DOCK_CATALOG_MODULES = Object.freeze([...ALLOWED_DOCK_MODULES, ...Object.keys(EMBEDDED_MODULES)]);

const MODULE_IMPACT_LEVELS = Object.freeze({
  wallpaper: 'medium',
  mascot: 'low',
  ai: 'low',
  telemetry: 'low',
  effortSlider: 'low',
  periodicModelPicker: 'low',
  inlineDiff: 'low',
  omni: 'low',
  contextMenu: 'low',
  projectPartitions: 'low',
  sidebarStudio: 'medium',
  contextGuard: 'low',
  composerDrafts: 'low',
});

const CACHE_RELS = Object.freeze({
  wallpaper: Object.freeze(['wallpapers/.cache', 'wallpapers/thumbnails', '.cache/wallpaper']),
  mascot: Object.freeze(['.cache/mascot', 'mascot-cache.json']),
  ai: Object.freeze(['.cache/ai', '.cache/suggester']),
});

const undos = new Map();
const UNDO_MS = 20_000;
const MAX_UNDOS = 24;
const SECRET_KEY_RE = /(?:key|token|secret|password|auth)/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const has = Object.hasOwn;
const isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const trim = (v) => (typeof v === 'string' ? v.trim() : '');
const resOpt = (v) => (trim(v) ? path.resolve(v.trim()) : '');
const modErr = (code, msg) => Object.assign(new Error(msg), { code });
const toJson = (v) => `${JSON.stringify(v, null, 2)}\n`;
const nowIso = () => new Date().toISOString();
const stripSecrets = (obj) =>
  Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !FORBIDDEN_KEYS.has(k) && !SECRET_KEY_RE.test(k)));

function assertModuleId(moduleId) {
  const id = trim(moduleId);
  if (!id) throw modErr('INVALID_MODULE', 'Module id must be a non-empty string');
  if (PROTECTED_CORE_MODULES.includes(id)) throw modErr('PROTECTED_MODULE', `Refusing to modify protected core module: ${id}`);
  if (!ALLOWED_DOCK_MODULES.includes(id) && !has(EMBEDDED_MODULES, id)) throw modErr('UNKNOWN_MODULE', `Unknown module id: ${id}`);
  return id;
}

export function normHiddenTabs(raw, mutate = null) {
  const seen = new Set();
  for (const part of trim(raw) ? raw.split(',') : (Array.isArray(raw) ? raw : [])) {
    const tok = trim(part);
    if (ALLOWED_DOCK_MODULES.includes(tok)) seen.add(tok);
  }
  mutate?.(seen);
  return ALLOWED_DOCK_MODULES.filter((m) => seen.has(m)).join(',');
}

function resolveDirs(baseDir, opts = {}) {
  const base = trim(baseDir);
  if (!base) throw new Error('baseDir must be a non-empty string');
  const root = path.resolve(base);
  noSym(root, 'base directory');
  const configDir = resOpt(opts?.configDir) || root;
  if (configDir !== root) noSym(configDir, 'config directory');
  const snapDir = path.join(root, 'backups', 'snapshots');
  return { root, configDir, snapDir, memPath: path.join(snapDir, MEM_FILE) };
}

function readJson(fp, label) {
  if (!noSym(fp, label)?.isFile()) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8').replace(/^\uFEFF/, ''));
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readMainCfg(root, cur) {
  return isObj(cur) ? { ...cur } : readJson(path.join(root, 'config.json'), 'config.json') || {};
}

function readMem(root, snapDir, memPath) {
  if (hasSymSeg(root, snapDir)) throw new Error(`Refusing symbolic link segment in snapshots path: ${snapDir}`);
  const p = readJson(memPath, MEM_FILE);
  return { ...p, version: p?.version ?? 1, modules: { ...p?.modules } };
}

function writeState(root, memPath, mem, nextCfg) {
  fs.mkdirSync(path.dirname(memPath), { recursive: true, mode: 0o700 });
  noSym(memPath, MEM_FILE);
  writeAtomic(memPath, toJson(mem), { mode: 0o600 });
  const cfgPath = path.join(root, 'config.json');
  noSym(cfgPath, 'config.json');
  writeAtomic(cfgPath, toJson(nextCfg), { mode: 0o600 });
}

export function readDockWidthPx(config) {
  const w = Number.isInteger(config?.dockWidthPx) ? config.dockWidthPx : config?.features?.dockWidthPx;
  return Number.isInteger(w) && w >= 380 && w <= 560 ? w : undefined;
}

function moduleEnabled(id, cfg) {
  const emb = EMBEDDED_MODULES[id];
  if (emb) {
    const mode = cfg[emb.configKey] ?? schema.DEFAULT_CONFIG[emb.configKey];
    return mode !== emb.offValue && mode !== false;
  }
  if (normHiddenTabs(cfg.hiddenDockTabs).split(',').includes(id)) return false;
  if (id === 'mascot') return cfg.mascot !== 'off' && cfg.mascot !== false;
  if (id === 'wallpaper') return cfg.wallpaperModule !== 'off' && cfg.wallpaperModule !== false;
  if (id === 'ai') return true;
  return true;
}

function cacheTargets(id, root, cfgDir) {
  const targets = new Map();
  const dirs = id === 'wallpaper' || cfgDir === root ? [root] : [root, cfgDir];
  for (const dir of dirs) for (const rel of CACHE_RELS[id] || []) targets.set(path.join(dir, rel), dir);
  return targets;
}

function rmCacheSafe(rootDir, target) {
  if (!inRoot(rootDir, target) || hasSymSeg(rootDir, target)) return false;
  const st = noSym(target, 'cache target');
  if (!st) return false;
  if (st.isDirectory()) fs.rmSync(target, { recursive: true, force: true });
  else if (st.isFile()) fs.unlinkSync(target);
  else return false;
  return true;
}

function getCacheStats(id, root, cfgDir) {
  const pending = [...cacheTargets(id, root, cfgDir).keys()];
  const visited = new Set();
  let cacheSizeBytes = 0;
  let cacheFiles = 0;
  while (pending.length) {
    const t = pending.pop();
    if (visited.has(t) || hasSymSeg(path.parse(t).root, t)) continue;
    visited.add(t);
    try {
      const st = fs.lstatSync(t);
      if (st.isDirectory()) for (const c of fs.readdirSync(t)) pending.push(path.join(t, c));
      else if (st.isFile()) {
        cacheSizeBytes += st.size;
        cacheFiles += 1;
      }
    } catch {}
  }
  return { cacheSizeBytes, cacheFiles };
}

function delUndo(token) {
  clearTimeout(undos.get(token)?.timer);
  undos.delete(token);
}

function clearUndo(root, id) {
  for (const [token, prior] of undos) if (prior.root === root && prior.moduleId === id) delUndo(token);
}

function publishUndo(undo) {
  clearUndo(undo.root, undo.moduleId);
  if (undos.size >= MAX_UNDOS) delUndo(undos.keys().next().value);
  undo.timer = setTimeout(() => delUndo(undo.token), UNDO_MS).unref();
  undos.set(undo.token, undo);
}

export function getModulesCatalog(baseDir, currentCfg = null, opts = {}) {
  const { root, configDir } = resolveDirs(baseDir, opts);
  const cfg = readMainCfg(root, currentCfg);
  return DOCK_CATALOG_MODULES.map((id) => {
    const emb = EMBEDDED_MODULES[id];
    const enabled = moduleEnabled(id, cfg);
    return {
      id,
      group: emb ? 'embedded' : 'standalone',
      category: emb ? 'tools' : 'visual',
      enabled,
      ...(emb ? { configKey: emb.configKey, offValue: emb.offValue, onValue: emb.onValue, ...(emb.beta ? { beta: true } : {}) } : {}),
      tags: emb ? [...emb.tags] : [id === 'ai' ? 'pure-css' : 'canvas-gpu'],
      impactLevel: MODULE_IMPACT_LEVELS[id] || 'low',
      suspendedLabelKey: enabled ? '' : 'searchDisabledModule',
      ...getCacheStats(id, root, configDir),
    };
  });
}

export function disableModule(baseDir, moduleId, currentCfg = null, opts = {}) {
  const id = assertModuleId(moduleId);
  const { root, configDir, snapDir, memPath } = resolveDirs(baseDir, opts);
  const cfg = readMainCfg(root, currentCfg);
  const snapshot = createSnapshot(root, `disable:${id}`, cfg);
  const mem = readMem(root, snapDir, memPath);
  const nextCfg = { ...cfg };
  const remCfg = {};
  const emb = EMBEDDED_MODULES[id];
  const prevPatch = { hidden: normHiddenTabs(cfg.hiddenDockTabs).split(',').includes(id) };

  if (emb) {
    prevPatch[emb.configKey] = cfg[emb.configKey];
    remCfg[emb.configKey] = cfg[emb.configKey] ?? emb.onValue;
    nextCfg[emb.configKey] = emb.offValue;
  } else if (id === 'mascot') {
    prevPatch.mascot = cfg.mascot;
    remCfg.mascot = trim(cfg.mascot) || 'crab';
    nextCfg.mascot = 'off';
  } else if (id === 'wallpaper') {
    prevPatch.wallpaperModule = cfg.wallpaperModule;
    remCfg.wallpaperModule = cfg.wallpaperModule ?? 'off';
    nextCfg.wallpaperModule = 'off';
  } else if (id === 'ai') {
    prevPatch.suggesterModule = cfg.suggesterModule;
    remCfg.suggesterModule = cfg.suggesterModule ?? 'off';
    nextCfg.suggesterModule = 'off';
  }

  if (!emb) nextCfg.hiddenDockTabs = normHiddenTabs(cfg.hiddenDockTabs, (s) => s.add(id));
  if (moduleEnabled(id, cfg) || !mem.modules[id]) {
    mem.modules[id] = { disabledAt: nowIso(), config: stripSecrets(remCfg) };
  }
  const cacheStats = getCacheStats(id, root, configDir);
  writeState(root, memPath, mem, nextCfg);

  const undo = {
    token: randomUUID(),
    root,
    moduleId: id,
    prevPatch,
    prevModule: mem.modules[id],
    expiresAt: Date.now() + UNDO_MS,
  };
  publishUndo(undo);

  const clearedCaches = opts?.clearCache === true
    ? [...cacheTargets(id, root, configDir)].filter(([t, d]) => rmCacheSafe(d, t)).map(([t]) => t)
    : [];

  return {
    ok: true,
    moduleId: id,
    config: nextCfg,
    snapshotId: snapshot.id,
    memory: { ...mem.modules[id], ...cacheStats },
    undoToken: undo.token,
    cacheCleared: opts?.clearCache === true,
    clearedCaches,
    ...cacheStats,
  };
}

export function enableModule(baseDir, moduleId, currentCfg = null, opts = {}) {
  const id = assertModuleId(moduleId);
  const { root, snapDir, memPath } = resolveDirs(baseDir, opts);
  const cfg = readMainCfg(root, currentCfg);
  const mem = readMem(root, snapDir, memPath);
  const memEntry = isObj(mem.modules[id]) ? mem.modules[id] : null;
  const memCfg = isObj(memEntry?.config) ? memEntry.config : {};
  const nextCfg = { ...cfg };
  const restoredKeys = [];
  const emb = EMBEDDED_MODULES[id];

  if (emb) {
    const saved = memCfg[emb.configKey];
    nextCfg[emb.configKey] = saved !== undefined && saved !== emb.offValue && saved !== false ? saved : emb.onValue;
    restoredKeys.push(emb.configKey);
  } else if (id === 'mascot') {
    const isValidMascot = (v) => Boolean(trim(v) && trim(v) !== 'off' && schema.normalizeMascotConfigValue(trim(v)) !== null);
    nextCfg.mascot = isValidMascot(memCfg.mascot) ? trim(memCfg.mascot) : isValidMascot(cfg.mascot) ? trim(cfg.mascot) : 'crab';
    restoredKeys.push('mascot');
  } else if (id === 'wallpaper') {
    nextCfg.wallpaperModule = memCfg.wallpaperModule === 'off' ? 'off' : 'on';
    restoredKeys.push('wallpaperModule');
  } else if (id === 'ai') {
    if (memCfg.suggesterModule === 'on') {
      nextCfg.suggesterModule = 'on';
      restoredKeys.push('suggesterModule');
    }
  }

  if (!emb) nextCfg.hiddenDockTabs = normHiddenTabs(cfg.hiddenDockTabs, (s) => s.delete(id));
  delete mem.modules[id];
  writeState(root, memPath, mem, nextCfg);
  clearUndo(root, id);
  return { ok: true, moduleId: id, config: nextCfg, restoredKeys, memoryRestored: Boolean(memEntry) };
}

export function undoModuleDisable(baseDir, undoToken, currentCfg = null, opts = {}) {
  const { root, snapDir, memPath } = resolveDirs(baseDir, opts);
  const undo = undos.get(undoToken);
  if (!undo || undo.root !== root || undo.expiresAt <= Date.now()) {
    throw modErr('INVALID_UNDO_TOKEN', 'The undo token is invalid or expired');
  }
  const { moduleId, prevPatch, prevModule } = undo;
  const nextCfg = readMainCfg(root, currentCfg);
  const mem = readMem(root, snapDir, memPath);
  if (!has(EMBEDDED_MODULES, moduleId)) {
    nextCfg.hiddenDockTabs = normHiddenTabs(nextCfg.hiddenDockTabs, (s) => (prevPatch.hidden ? s.add(moduleId) : s.delete(moduleId)));
  }
  for (const [k, v] of Object.entries(prevPatch)) {
    if (k === 'hidden') continue;
    if (v === undefined) delete nextCfg[k];
    else nextCfg[k] = v;
  }
  if (prevModule) mem.modules[moduleId] = prevModule;
  else delete mem.modules[moduleId];
  writeState(root, memPath, mem, nextCfg);
  delUndo(undoToken);
  return { ok: true, moduleId, enabled: moduleEnabled(moduleId, nextCfg), config: nextCfg };
}
