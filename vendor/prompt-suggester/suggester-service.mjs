// AGY Prism Studio — Channel 11 Prompt Suggester Service (Beta)

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  assertNoSymlink,
  atomicWriteFileExclusiveSync,
} from '../../src/security/net-guard.mjs';
import {
  buildNoThinkingParams,
  chatSamplingParams,
  extractMessageContentText,
  isKeylessAllowedEndpoint,
  redactSecrets,
  sameUrlOrigin,
} from './ai-profile-store.mjs';

export const ALLOWED_SUGGESTER_ACTIONS = new Set([
  'get-config',
  'save-config',
  'fetch-models',
  'test-connection',
  'suggest',
  'cancel',
  'clear-cache',
]);

export const DEFAULT_SUGGESTER_CONFIG = Object.freeze({
  version: 1,
  enabled: false,
  ttlMinutes: 15,
  activeProfileId: '',
  modelsByProfile: Object.freeze({}),
});

const MAX_TURNS = 6;
const MAX_TURN_CHARS = 2200;
const MAX_TOTAL_CONTEXT_CHARS = 7200;
const MAX_CACHE_ENTRIES = 32;

const SYCOPHANTIC_PREFIX_RE =
  /^(?:(?:Tuyệt\s+vời|Rất\s+tốt|Tốt\s+lắm|Hoàn\s+hảo|Hiểu\s+rồi|Đã\s+rõ|Được\s+rồi|Cảm\s+ơn(?:\s+bạn)?|Awesome|Great(?:\s+job|\s+work)?|Nice(?:\s+work)?|Looks\s+good|Perfect|Amazing|Got\s+it|Okay|Thanks(?:\s+a\s+lot)?|Thank\s+you)[!,.\s]+)+/i;

const BRACKET_PLACEHOLDER_RE =
  /\[[^\]\n]{1,24}(?:dữ\s+liệu|kết\s+quả|đầu\s+ra|nhật\s+ký|nội\s+dung|đường\s+dẫn|mã\s+nguồn|data|result|output|log|path|here)[^\]\n]*\]/i;

// Block self-narration monologues, keeping only explicit AI-directed instructions
const SELF_NARRATION_RE =
  /^(?:(?:để\s+tôi|tôi\s+sẽ)\s+(?:đi\s+)?(?:kiểm\s+tra|xem|thử|mở)\b|(?:let\s+me|i\s+will|i'll)\s+go\s+(?:check|look|test|try|open)\b)/i;

const VI_DIACRITIC_RE = /[\u0102\u0103\u0110\u0111\u0128\u0129\u0168\u0169\u01a0-\u01b0\u1ea0-\u1ef9]/g;

// Filter non-chat models (embeddings, audio, image/video gen, moderation) and prioritize low-latency chat models
const NON_CHAT_MODEL_RE = new RegExp(
  [
    '(?:^|[-_/:.])(?:embedding|embeddings|rerank|moderation|whisper|tts|transcribe|imagen|dall-e|veo|sora|lyria|aqa)(?:$|[-_/:.\\d])',
    '(?:^|[-_/:.])(?:native-audio|computer-use|deep-research|robotics|customtools|live-translate|nano-banana)(?:$|[-_/:.\\d])',
    '-image(?:-|$)',
    '-live(?:-|$)',
    '-realtime(?:-|$)',
    '^antigravity-preview(?:-|$)',
    '^gemini-decision(?:-|$)',
    '^genie-(?:\\d|$)',
    '^(?:babbage|davinci)-002$',
  ].join('|'),
  'i'
);
const FAST_CHAT_MODEL_RE = /(?:^|[-_/:.])(?:flash|mini|nano|haiku|deepseek-chat|turbo|lite)(?:$|[-_/:.\d])/i;

// Normalize language code (vi / en)
function normalizeSuggesterLang(raw, defaultLang = 'en') {
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s || s === 'auto') return defaultLang;
  if (/^vi(?:\b|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';
  if (/^en(?:\b|-)/.test(s) || s === 'english') return 'en';
  return defaultLang;
}

export function curateChatModelList(rawModels = []) {
  if (!Array.isArray(rawModels) || rawModels.length === 0) return [];
  const unique = Array.from(
    new Set(rawModels.map((m) => String(m || '').trim()).filter(Boolean))
  );
  const chatCapable = unique.filter((id) => !NON_CHAT_MODEL_RE.test(id));
  const pool = chatCapable.length > 0 ? chatCapable : unique;
  return pool.sort((a, b) => {
    const aFast = FAST_CHAT_MODEL_RE.test(a) ? 0 : 1;
    const bFast = FAST_CHAT_MODEL_RE.test(b) ? 0 : 1;
    if (aFast !== bFast) return aFast - bFast;
    return a.localeCompare(b);
  });
}

function statNoSymlinkSync(targetPath, opts = {}) {
  const resolved = assertNoSymlink(targetPath, opts);
  try {
    return fs.lstatSync(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function atomicWriteJsonSync(filePath, dataObj) {
  atomicWriteFileExclusiveSync(filePath, JSON.stringify(dataObj, null, 2) + '\n', 0o600);
}

// Redact all known secrets and built-in credential regexes so no saved profile API key leaks
function redactWithKeys(text, keys = []) {
  const list = Array.isArray(keys)
    ? Array.from(new Set(keys.map((k) => String(k || '').trim()).filter(Boolean)))
    : typeof keys === 'string' && keys.trim()
    ? [keys.trim()]
    : [];
  let out = redactSecrets(text, list[0] || '');
  for (let i = 1; i < list.length; i++) {
    out = redactSecrets(out, list[i]);
  }
  return out;
}

export function sanitizeSuggesterConfig(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  // Strict fail-closed for Beta: missing enabled field defaults to false to prevent silent quota usage
  const enabled = Boolean(src.enabled);
  const rawTtl = Number(src.ttlMinutes);
  const ttlMinutes = Number.isFinite(rawTtl)
    ? Math.max(1, Math.min(120, Math.round(rawTtl)))
    : 15;
  const rawProf =
    typeof src.activeProfileId === 'string'
      ? src.activeProfileId
      : typeof src.profileId === 'string'
      ? src.profileId
      : '';
  const activeProfileId = rawProf.trim().slice(0, 80);

  const modelsByProfile = {};
  if (src.modelsByProfile && typeof src.modelsByProfile === 'object' && !Array.isArray(src.modelsByProfile)) {
    for (const [k, v] of Object.entries(src.modelsByProfile)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const pid = String(k || '').trim().slice(0, 80);
      const mid = typeof v === 'string' ? v.trim().slice(0, 140) : '';
      if (pid && mid) modelsByProfile[pid] = mid;
    }
  }

  return {
    version: 1,
    enabled,
    ttlMinutes,
    activeProfileId,
    modelsByProfile,
  };
}

export function detectConversationLang(turns = [], fallbackLang = 'en') {
  const normFallback = normalizeSuggesterLang(fallbackLang, 'en');
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (!t || t.role !== 'user') continue;
    const s = String(t.text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`\n]+`/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .trim();
    if (!s) continue;

    if ((s.match(VI_DIACRITIC_RE) || []).length >= 2) return 'vi';
    const latinWords = (s.match(/[A-Za-z]{2,}/g) || []).length;
    if (latinWords >= 2) {
      return normFallback === 'vi' ? 'vi' : 'en';
    }
  }
  return normFallback;
}

export function sanitizeConversationTurns(rawTurns = [], explicitKeys = '') {
  if (!Array.isArray(rawTurns)) return [];
  const cleaned = [];
  for (const item of rawTurns) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : '';
    if (!role) continue;
    let text = String(item.text || '')
      .replace(/\r\n/g, '\n')
      .replace(/<\/?(?:conversation_turn|conversation_context|system_instruction)\b[^>]*>/gi, '')
      .replace(/^(?:Agent working|Running\s*[^\n]*)\s*$/gim, '')
      .replace(/```[\w-]*\n([\s\S]*?)```/g, (full, code) => {
        const trimmedCode = String(code || '').trim();
        if (trimmedCode.length <= 450) return full;
        return `\`\`\`\n${trimmedCode.slice(0, 300)}\n... [truncated]\n\`\`\``;
      });
    text = redactWithKeys(text, explicitKeys)
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!text) continue;
    if (role === 'assistant' && /^(?:Agent working|Thinking|Running\b)/i.test(text) && text.length < 140) {
      continue;
    }
    if (text.length > MAX_TURN_CHARS) {
      text =
        role === 'assistant'
          ? `${text.slice(0, 700)}\n...\n${text.slice(-1400)}`
          : text.slice(-MAX_TURN_CHARS);
    }
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.role === role) {
      prev.text = `${prev.text}\n\n${text}`.slice(-MAX_TURN_CHARS);
    } else {
      cleaned.push({ role, text });
    }
  }

  const recent = cleaned.slice(-MAX_TURNS);
  let total = 0;
  const bounded = [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const t = recent[i];
    if (total + t.text.length > MAX_TOTAL_CONTEXT_CHARS && bounded.length >= 2) {
      const remain = MAX_TOTAL_CONTEXT_CHARS - total;
      if (remain > 200) {
        bounded.unshift({ role: t.role, text: t.text.slice(-remain) });
      }
      break;
    }
    total += t.text.length;
    bounded.unshift(t);
  }
  return bounded;
}

export function parseSingleSuggestion(rawText = '') {
  const text = String(rawText || '')
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .replace(/```[\w-]*|```/g, '')
    .trim();
  if (!text) return '';

  const cleanOne = (s) =>
    String(s || '')
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .replace(SYCOPHANTIC_PREFIX_RE, '')
      .replace(/\s+/g, ' ')
      .replace(/\.+$/, '')
      .trim();

  const isAcceptable = (s) => {
    if (!s || s.length < 2 || s.length > 120) return false;
    if (/^(?:suggestion|output|none|null|nothing|n\/a|empty|silence|không có)\s*:?\.?$/i.test(s)) return false;
    if (s.startsWith('{') || s.startsWith('[')) return false;
    if (BRACKET_PLACEHOLDER_RE.test(s)) return false;
    if (SELF_NARRATION_RE.test(s)) return false;
    return true;
  };

  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      const cand =
        typeof parsed?.suggestion === 'string'
          ? parsed.suggestion
          : Array.isArray(parsed?.suggestions)
          ? parsed.suggestions[0]
          : Array.isArray(parsed)
          ? parsed[0]
          : '';
      const cleaned = cleanOne(cand);
      if (isAcceptable(cleaned)) return cleaned;
    } catch {}
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const cleaned = cleanOne(rawLine);
    if (isAcceptable(cleaned)) return cleaned;
  }
  return '';
}

function buildSamplingInstruction(lang = 'en') {
  const langLabelMap = {
    en: 'English',
    vi: "Vietnamese (Tiếng Việt — tự nhiên, súc tích theo ngữ cảnh lập trình)",
  };
  const normLang = normalizeSuggesterLang(lang, 'en');
  const langLabel = langLabelMap[normLang] || langLabelMap.en;

  return [
    '[SUGGESTION MODE: Predict what the user might naturally type next into the coding agent.]',
    'FIRST: Look at the user\'s recent messages and original goal. Your job is to help the user save time and phrase their next prompt cleanly ALONG THEIR EXISTING DIRECTION — NEVER invent new tasks or change their direction.',
    'THE TEST: Would the user see it and think "I was just about to type that"?',
    '',
    'WHEN TO SUGGEST (be specific, crisp, and natural):',
    '- Assistant asked a confirmation/choice question at the end -> phrase the natural decision aligned with the user\'s prior intent (e.g., "Apply this fix", "Sure, finish the rest").',
    '- User asked for a multi-step goal and an earlier step just finished -> prompt the remaining step they already asked for (e.g., user asked "fix bug and run tests", bug is fixed -> "Run the tests to verify"; diagnosis finished -> "Fix based on that root cause").',
    '- Code was just written/modified but not yet verified or committed -> suggest the immediate verification or commit only if clearly expected in this workflow.',
    '',
    'WHEN TO STAY SILENT (reply with NOTHING):',
    '- The task is already implemented, tested, and deployed/verified with NO open question or unfinished step -> reply NOTHING.',
    '- After an ambiguous error or open-ended design trade-off where the user needs to think or inspect -> reply NOTHING.',
    '',
    'NEVER SUGGEST:',
    '- New feature ideas, extra audits, or tangential checks the user never asked about (e.g., do NOT invent "check responsive layout" or "optimize performance").',
    '- Self-action monologues ("Let me check settings", "Let me try this first").',
    '- Evaluative/flattery filler ("looks good", "thanks", "great").',
    '- Assistant-voice ("Let me...", "I\'ll...") or multiple sentences.',
    '',
    `Format: ONE short, direct phrase in ${langLabel} (2-12 words), matching the user's concise tone, with no quotes and no trailing period. Or reply with NOTHING.`,
  ].join('\n');
}

function buildLowEffortParams(model, baseUrl = '') {
  const base = buildNoThinkingParams(model, baseUrl);
  if (base) return base;
  const m = String(model || '').trim().toLowerCase();
  if (/^gemini-(?:2\.5|3)/i.test(m)) {
    return { reasoning_effort: 'low' };
  }
  return null;
}

function migrateLegacySuggesterConfigSync(targetPath) {
  try {
    const resolved = path.resolve(targetPath);
    if (path.basename(resolved) !== 'agy-prism-studio-suggester.json') return false;
    try {
      fs.lstatSync(resolved);
      return false;
    } catch (err) {
      if (!err || err.code !== 'ENOENT') return false;
    }
    const dir = path.dirname(resolved);
    const dirStat = statNoSymlinkSync(dir, { expectDir: true });
    if (!dirStat || !dirStat.isDirectory()) return false;
    const legacyPath = path.join(dir, 'obsidian-prism-suggester.json');
    if (legacyPath === resolved) return false;
    const srcStat = statNoSymlinkSync(legacyPath);
    if (!srcStat || !srcStat.isFile()) return false;
    const raw = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
    atomicWriteJsonSync(resolved, sanitizeSuggesterConfig(raw));
    return true;
  } catch {
    return false;
  }
}

export class PromptSuggesterService {
  constructor(options = {}) {
    const configDir = options.configDir || path.join(os.homedir(), '.gemini', 'config');
    this.configFile = options.configFile || path.join(configDir, 'agy-prism-studio-suggester.json');
    migrateLegacySuggesterConfigSync(this.configFile);
    this._aiProfileStore = options.aiProfileStore || null;
    this._getAiProfileStore =
      typeof options.getAiProfileStore === 'function' ? options.getAiProfileStore : null;
    this._configCache = null;
    this._memCache = new Map();
    this._inflight = new Map();
  }

  loadConfig() {
    if (this._configCache) {
      return {
        ...this._configCache,
        modelsByProfile: { ...(this._configCache.modelsByProfile || {}) },
      };
    }
    try {
      const st = statNoSymlinkSync(this.configFile);
      if (st && st.isFile()) {
        const raw = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
        this._configCache = sanitizeSuggesterConfig(raw);
        return {
          ...this._configCache,
          modelsByProfile: { ...this._configCache.modelsByProfile },
        };
      }
    } catch {}
    this._configCache = sanitizeSuggesterConfig(DEFAULT_SUGGESTER_CONFIG);
    return {
      ...this._configCache,
      modelsByProfile: { ...this._configCache.modelsByProfile },
    };
  }

  getConfigSync() {
    return this.loadConfig();
  }

  saveConfig(patch = {}) {
    const cur = this.loadConfig();
    const nextModelsByProfile =
      patch && patch.modelsByProfile && typeof patch.modelsByProfile === 'object'
        ? patch.modelsByProfile
        : cur.modelsByProfile;
    const merged = sanitizeSuggesterConfig({
      ...cur,
      ...(patch && typeof patch === 'object' ? patch : {}),
      modelsByProfile: nextModelsByProfile,
    });
    atomicWriteJsonSync(this.configFile, merged);
    this._configCache = merged;
    return {
      ...merged,
      modelsByProfile: { ...merged.modelsByProfile },
    };
  }

  async _resolveAiProfileStore() {
    if (this._aiProfileStore) return this._aiProfileStore;
    if (this._getAiProfileStore) {
      try {
        return await this._getAiProfileStore();
      } catch {
        return null;
      }
    }
    return null;
  }

  _resolveSuggesterModelForProfile(profileObj, cfg) {
    if (!profileObj) return '';
    const ownModel = cfg?.modelsByProfile?.[profileObj.id];
    if (typeof ownModel === 'string' && ownModel.trim()) {
      return ownModel.trim();
    }
    return String(profileObj.model || '').trim();
  }

  async _inspectAiBackend() {
    const cfg = this.loadConfig();
    const tr = await this._resolveAiProfileStore();
    if (!tr || typeof tr._resolveEffectiveCredentials !== 'function') {
      return {
        ready: false,
        tr: null,
        selectedProfileId: '',
        profileName: '',
        model: '',
        profiles: [],
        baseUrl: '',
        apiKey: '',
        allowInsecureHttp: false,
        allApiKeys: [],
      };
    }
    try {
      const sanitized =
        typeof tr.getSanitizedConfig === 'function' ? tr.getSanitizedConfig() : null;
      const store = typeof tr.loadStore === 'function' ? tr.loadStore() : {};
      const rawProfiles = Array.isArray(store?.profiles) ? store.profiles.filter(Boolean) : [];
      const baseSanitizedProfiles = Array.isArray(sanitized?.profiles)
        ? sanitized.profiles
        : rawProfiles.map((p) => ({
            id: String(p.id || ''),
            name: String(p.name || p.id || ''),
            baseUrl: String(p.baseUrl || ''),
            model: String(p.model || ''),
            hasApiKey: Boolean(p.apiKey),
            keylessAllowed: isKeylessAllowedEndpoint(p.baseUrl),
            maskedKey: '',
          }));

      // Overlay per-profile suggester model selection (shared credentials, independent model IDs)
      const suggesterProfiles = baseSanitizedProfiles.map((p) => ({
        ...p,
        model: this._resolveSuggesterModelForProfile(p, cfg),
      }));

      const checkCreds = (profileObj = null) => {
        if (!profileObj) {
          return { ok: false, creds: { baseUrl: '', apiKey: '' }, model: '', profile: null };
        }
        const effectiveModel = this._resolveSuggesterModelForProfile(profileObj, cfg);
        const c = tr._resolveEffectiveCredentials({
          profileId: profileObj.id,
          model: effectiveModel,
        });
        const ok = Boolean(
          !c.baseUrlError &&
            c.baseUrl &&
            effectiveModel &&
            (c.apiKey || isKeylessAllowedEndpoint(c.baseUrl))
        );
        return { ok, creds: c, model: effectiveModel, profile: profileObj };
      };

      let targetProfile = cfg.activeProfileId
        ? rawProfiles.find((p) => p.id === cfg.activeProfileId) || null
        : null;

      if (!targetProfile && rawProfiles.length > 0) {
        const storeActive = rawProfiles.find((p) => p.id === store?.activeProfileId) || null;
        if (storeActive && checkCreds(storeActive).ok) {
          targetProfile = storeActive;
        } else {
          targetProfile =
            rawProfiles.find((p) => checkCreds(p).ok) || storeActive || rawProfiles[0];
        }
      }

      const chosen = checkCreds(targetProfile);
      const selectedProfileId = String(
        targetProfile?.id || cfg.activeProfileId || store?.activeProfileId || ''
      ).trim();

      // Collect non-empty API keys from all saved profiles for unified conversation and error redaction
      const allApiKeys = Array.from(
        new Set(
          rawProfiles
            .map((p) => (typeof p?.apiKey === 'string' ? p.apiKey.trim() : ''))
            .concat(chosen.creds?.apiKey ? [String(chosen.creds.apiKey).trim()] : [])
            .filter(Boolean)
        )
      );

      return {
        ready: chosen.ok,
        tr,
        selectedProfileId,
        profileName: String(chosen.profile?.name || '').trim(),
        model: chosen.model,
        profiles: suggesterProfiles,
        baseUrl: String(chosen.creds?.baseUrl || '').trim(),
        apiKey: String(chosen.creds?.apiKey || '').trim(),
        allowInsecureHttp: Boolean(chosen.creds?.allowInsecureHttp),
        allApiKeys,
      };
    } catch {
      return {
        ready: false,
        tr: null,
        selectedProfileId: '',
        profileName: '',
        model: '',
        profiles: [],
        baseUrl: '',
        apiKey: '',
        allowInsecureHttp: false,
        allApiKeys: [],
      };
    }
  }

  async getPublicState() {
    const cfg = this.loadConfig();
    const ai = await this._inspectAiBackend();
    return {
      ok: true,
      config: {
        ...cfg,
        activeProfileId: ai.selectedProfileId || cfg.activeProfileId || '',
      },
      profiles: ai.profiles,
      backend: {
        aiReady: ai.ready,
        engine: ai.ready ? 'ai' : 'unconfigured',
        profileId: ai.selectedProfileId,
        profileName: ai.profileName,
        model: ai.model,
      },
      cacheCount: this._memCache.size,
    };
  }

  async saveWorkbenchConfig(payload = {}) {
    const curCfg = this.loadConfig();
    const nextModelsByProfile = { ...(curCfg.modelsByProfile || {}) };
    const tr = await this._resolveAiProfileStore();

    if (Array.isArray(payload?.profiles) && tr && typeof tr.saveConfig === 'function') {
      const prevStore = typeof tr.loadStore === 'function' ? tr.loadStore() : {};
      const prevMap = new Map(
        (Array.isArray(prevStore?.profiles) ? prevStore.profiles : []).map((p) => [p.id, p])
      );

      const validIds = new Set();
      const providerSyncedProfiles = payload.profiles.map((p) => {
        const pid = String(p?.id || '').trim();
        if (pid) validIds.add(pid);
        const suggesterModel = typeof p?.model === 'string' ? p.model.trim() : '';
        if (pid && suggesterModel) {
          nextModelsByProfile[pid] = suggesterModel;
        }

        const existingProf = prevMap.get(pid);
        const rawKey = typeof p?.apiKey === 'string' ? p.apiKey.trim() : '';
        const allowHttpOpt = {
          allowInsecureHttp: Boolean(
            p?.allowInsecureHttp ?? existingProf?.allowInsecureHttp ?? prevStore?.allowInsecureHttp
          ),
        };
        let inheritedKey = '';
        if (!rawKey && p?.copyKeyFromId && !existingProf) {
          const srcProf = prevMap.get(p.copyKeyFromId);
          if (srcProf && srcProf.apiKey && sameUrlOrigin(p?.baseUrl, srcProf.baseUrl, allowHttpOpt)) {
            inheritedKey = srcProf.apiKey;
          }
        }

        const originMatches = !existingProf || sameUrlOrigin(p?.baseUrl, existingProf.baseUrl, allowHttpOpt);
        const isMaskedKey = rawKey.includes('••••');
        const effectiveKey = isMaskedKey ? (originMatches ? rawKey : '') : rawKey || inheritedKey;
        const nextModel = suggesterModel || existingProf?.model || 'gpt-4o-mini';

        return {
          id: pid,
          name: p?.name,
          baseUrl: p?.baseUrl,
          model: nextModel,
          apiKey: effectiveKey,
          keepExistingKey: Boolean(p?.keepExistingKey !== false && !inheritedKey && originMatches),
          ...(p?.allowInsecureHttp !== undefined ? { allowInsecureHttp: Boolean(p.allowInsecureHttp) } : {}),
        };
      });

      // Clean up per-profile model entries for deleted profiles
      for (const oldId of Object.keys(nextModelsByProfile)) {
        if (!validIds.has(oldId)) delete nextModelsByProfile[oldId];
      }

      const nextActiveProfileId = providerSyncedProfiles.some((p) => p.id === prevStore?.activeProfileId)
        ? prevStore.activeProfileId
        : providerSyncedProfiles[0]?.id || 'default';

      const saveRes = tr.saveConfig({
        activeProfileId: nextActiveProfileId,
        profiles: providerSyncedProfiles,
      });
      if (saveRes && saveRes.ok === false) {
        return { ok: false, error: saveRes.error || 'Failed to save profiles' };
      }
    }

    const patch = { modelsByProfile: nextModelsByProfile };
    if (payload?.enabled !== undefined) patch.enabled = Boolean(payload.enabled);
    if (payload?.ttlMinutes !== undefined) patch.ttlMinutes = payload.ttlMinutes;
    if (typeof payload?.activeProfileId === 'string') {
      patch.activeProfileId = payload.activeProfileId;
    }
    this.saveConfig(patch);
    return this.getPublicState();
  }

  async fetchModels(payload = {}) {
    const ai = await this._inspectAiBackend();
    if (!ai.tr || typeof ai.tr.fetchModels !== 'function') {
      return { ok: false, error: 'AI profile service unavailable' };
    }
    const copyId = String(payload?.copyKeyFromId || '').trim();
    const copySrc = copyId ? ai.profiles.find((p) => p.id === copyId) : null;
    const lookupProfileId = String((copySrc && sameUrlOrigin(payload?.baseUrl, copySrc.baseUrl) ? copyId : '') || payload?.profileId || ai.selectedProfileId || '').trim();
    const res = await ai.tr.fetchModels({
      profileId: lookupProfileId,
      baseUrl: payload?.baseUrl,
      apiKey: payload?.apiKey,
      ...(payload?.allowInsecureHttp !== undefined ? { allowInsecureHttp: Boolean(payload.allowInsecureHttp) } : {}),
    });
    if (!res || !res.ok || !Array.isArray(res.models)) return res;
    const curated = curateChatModelList(res.models);
    return {
      ...res,
      models: curated,
      count: curated.length,
      rawCount: res.models.length,
    };
  }

  async testConnection(payload = {}) {
    if (Array.isArray(payload?.profiles)) {
      const saved = await this.saveWorkbenchConfig(payload);
      if (saved && saved.ok === false) return saved;
    }
    const ai = await this._inspectAiBackend();
    if (!ai.tr || typeof ai.tr.testConnection !== 'function') {
      return { ok: false, error: 'AI profile service unavailable' };
    }
    const lookupProfileId = String(
      payload?.activeProfileId || payload?.profileId || ai.selectedProfileId || ''
    ).trim();
    return ai.tr.testConnection({
      profileId: lookupProfileId,
      baseUrl: payload?.baseUrl,
      model: payload?.model || ai.model,
      apiKey: payload?.apiKey,
      ...(payload?.allowInsecureHttp !== undefined ? { allowInsecureHttp: Boolean(payload.allowInsecureHttp) } : {}),
    });
  }

  cancelRequest(requestId = '') {
    const id = String(requestId || '').trim();
    if (!id) {
      let count = 0;
      for (const ctl of this._inflight.values()) {
        try {
          ctl.abort();
          count += 1;
        } catch {}
      }
      this._inflight.clear();
      return { ok: true, cancelled: count > 0, count };
    }
    const ctl = this._inflight.get(id);
    if (ctl) {
      this._inflight.delete(id);
      try {
        ctl.abort();
      } catch {}
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  clearCache() {
    const cleared = this._memCache.size;
    this._memCache.clear();
    return { ok: true, cleared, count: 0 };
  }

  _getCache(key, ttlMinutes = null) {
    if (!this._memCache.has(key)) return null;
    const val = this._memCache.get(key);
    const rawTtl = ttlMinutes == null || ttlMinutes === '' ? NaN : Number(ttlMinutes);
    const ttl = Number.isFinite(rawTtl) ? Math.max(1, Math.min(120, Math.round(rawTtl))) : this.loadConfig().ttlMinutes;
    const ttlMs = (ttl || 15) * 60_000;
    const ts = Number(val?.cachedAt ?? val?.createdAt ?? 0);
    if (!ts || Date.now() - ts >= ttlMs) {
      this._memCache.delete(key);
      return null;
    }
    this._memCache.delete(key);
    this._memCache.set(key, val);
    return val;
  }

  _setCache(key, val) {
    if (this._memCache.has(key)) this._memCache.delete(key);
    const entry = val && typeof val === 'object' ? { ...val, cachedAt: Number(val.cachedAt) || Date.now() } : val;
    this._memCache.set(key, entry);
    while (this._memCache.size > MAX_CACHE_ENTRIES) {
      const oldest = this._memCache.keys().next().value;
      this._memCache.delete(oldest);
    }
  }

  async suggest(input = {}) {
    const cfg = this.loadConfig();
    if (!cfg.enabled) {
      return { ok: false, reason: 'disabled', error: 'Prompt suggester is disabled' };
    }
    const ai = await this._inspectAiBackend();
    if (!ai.ready || !ai.tr || typeof ai.tr._request !== 'function') {
      return { ok: false, reason: 'ai-not-configured' };
    }

    const secretKeys = ai.allApiKeys && ai.allApiKeys.length > 0 ? ai.allApiKeys : ai.apiKey;
    const turns = sanitizeConversationTurns(input?.turns, secretKeys);
    if (turns.length === 0) {
      return { ok: false, reason: 'empty-conversation', error: 'No conversation history yet' };
    }

    const detectedLang = detectConversationLang(turns, input?.lang || 'en');
    const forceRefresh = Boolean(input?.forceRefresh);
    const cacheSeed = JSON.stringify({
      v: 8,
      turns,
      lang: detectedLang,
      engine: `${ai.baseUrl}|${ai.model}`,
    });
    const cacheKey = crypto.createHash('sha256').update(cacheSeed).digest('hex').slice(0, 24);

    if (!forceRefresh) {
      const hit = this._getCache(cacheKey, cfg.ttlMinutes);
      if (hit && hit.suggestion) {
        return {
          ok: true,
          suggestion: hit.suggestion,
          engine: 'ai',
          model: hit.model || ai.model,
          lang: detectedLang,
          cached: true,
        };
      }
    }

    const reqId = String(input?.requestId || `sug_${Date.now()}`).trim();
    const prevCtl = this._inflight.get(reqId);
    if (prevCtl) {
      try {
        prevCtl.abort();
      } catch {}
    }
    const abortCtl = new AbortController();
    this._inflight.set(reqId, abortCtl);
    const timeoutTimer = setTimeout(() => {
      try {
        abortCtl.abort(new Error('Suggest request timed out'));
      } catch {}
    }, 15000);
    if (timeoutTimer.unref) timeoutTimer.unref();

    try {
      const chatMessages = turns.map((t) => ({
        role: t.role === 'user' ? 'user' : 'assistant',
        content: t.text,
      }));
      const samplingInstruction = buildSamplingInstruction(detectedLang);
      if (chatMessages[chatMessages.length - 1]?.role === 'user') {
        chatMessages.push({ role: 'assistant', content: '(Acknowledged.)' });
      }
      chatMessages.push({
        role: 'user',
        content: `[SAMPLING_INSTRUCTION — DO NOT ANSWER AS ASSISTANT]\n${samplingInstruction}`,
      });

      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (ai.apiKey) {
        headers.Authorization = `Bearer ${ai.apiKey}`;
      }

      const targetModel = ai.model;
      const lowEffort = buildLowEffortParams(targetModel, ai.baseUrl);
      const sendOnce = (includeLowEffort) => {
        const payload = {
          model: targetModel,
          stream: false,
          ...chatSamplingParams(targetModel, forceRefresh ? 0.4 : 0.2, 400),
          messages: chatMessages,
        };
        if (includeLowEffort && lowEffort) {
          Object.assign(payload, lowEffort);
        }
        return ai.tr._request(`${ai.baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          redirect: 'error',
          allowInsecureHttp: ai.allowInsecureHttp === true,
          body: JSON.stringify(payload),
          signal: abortCtl.signal,
        });
      };

      let res = await sendOnce(Boolean(lowEffort));
      if (!res.ok && lowEffort && (res.status === 400 || res.status === 422)) {
        try {
          await res.body?.cancel?.();
        } catch {}
        res = await sendOnce(false);
      }

      if (!res.ok) {
        const errSnippet =
          typeof ai.tr._readResponseTextBounded === 'function'
            ? await ai.tr._readResponseTextBounded(res, 16384).catch(() => '')
            : '';
        return {
          ok: false,
          reason: 'upstream-error',
          error: `HTTP ${res.status}: ${redactWithKeys(errSnippet.slice(0, 160), secretKeys)}`,
        };
      }

      const rawBody =
        typeof ai.tr._readResponseTextBounded === 'function'
          ? await ai.tr._readResponseTextBounded(res, 256 * 1024)
          : await res.text();
      let data;
      try {
        data = JSON.parse(rawBody);
      } catch {
        return { ok: false, reason: 'upstream-error', error: 'Invalid JSON from upstream' };
      }
      const rawContent =
        extractMessageContentText(data?.choices?.[0]?.message?.content) ||
        extractMessageContentText(data?.choices?.[0]?.text);
      if (/^\s*(?:NOTHING|NONE|NULL)\s*\.?\s*$/i.test(rawContent)) {
        return { ok: false, reason: 'no-clear-step' };
      }
      const suggestion = parseSingleSuggestion(rawContent);
      if (!suggestion) {
        return { ok: false, reason: 'empty-suggestion', error: 'Model returned empty suggestion' };
      }

      this._setCache(cacheKey, {
        suggestion,
        engine: 'ai',
        model: targetModel,
      });

      return {
        ok: true,
        suggestion,
        engine: 'ai',
        model: targetModel,
        profileName: ai.profileName,
        lang: detectedLang,
        cached: false,
      };
    } catch (err) {
      const abortReason = String(abortCtl.signal.reason?.message || abortCtl.signal.reason || err?.message || '');
      if (abortCtl.signal.aborted && !/timed?\s*out/i.test(abortReason)) {
        return { ok: false, cancelled: true, reason: 'cancelled' };
      }
      return {
        ok: false,
        reason: 'upstream-error',
        error: redactWithKeys(err?.message || 'Suggestion request failed', secretKeys).slice(0, 180),
      };
    } finally {
      clearTimeout(timeoutTimer);
      if (this._inflight.get(reqId) === abortCtl) {
        this._inflight.delete(reqId);
      }
    }
  }

  async handleAction(action, payload = {}) {
    if (!ALLOWED_SUGGESTER_ACTIONS.has(action)) {
      return { ok: false, error: `Unsupported suggester action: ${action}` };
    }
    switch (action) {
      case 'get-config':
        return this.getPublicState();
      case 'save-config':
        return this.saveWorkbenchConfig(payload);
      case 'fetch-models':
        return this.fetchModels(payload);
      case 'test-connection':
        return this.testConnection(payload);
      case 'suggest':
        return this.suggest(payload);
      case 'cancel':
        return this.cancelRequest(payload?.requestId);
      case 'clear-cache':
        return this.clearCache();
      default:
        return { ok: false, error: 'Unhandled action' };
    }
  }

  dispose() {
    this.cancelRequest();
    this._memCache.clear();
  }
}

export function createPromptSuggesterService(options = {}) {
  return new PromptSuggesterService(options);
}

export default createPromptSuggesterService;
