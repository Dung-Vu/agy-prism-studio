// AGY Prism Studio — SSRF-Hardened AI Profile Store for Prompt Suggester (Ch11)
// Manages OpenAI-compatible provider profiles, credential redaction, /models discovery, and connection tests.

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  BLOCKED_AI_PORTS, parseIpv4Octets, isExplicitLoopbackHost, isBlockedSsrfHost,
  isLanModelEndpoint, isPrivateOrReservedIp, isRemoteInsecureHttpWithCredentials,
  REMOTE_HTTP_CREDENTIALS_ERROR, verifyOutboundUrlSafety, pinnedOutboundRequest,
  assertNoSymlink, atomicWriteFileExclusiveSync,
} from '../../src/security/net-guard.mjs';

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const MAX_PROFILES = 12;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const OPENCODE_SESSION_ID = `ses_${crypto.randomBytes(13).toString('hex')}`;

// OpenCode Go (/zen/go/v1) rejects requests lacking a per-session x-opencode-session header with HTTP 400 MissingSessionID.
export function applyProviderCompatHeaders(headers, rawUrl) {
  if (!headers || typeof headers !== 'object') return headers;
  const s = String(rawUrl || '').trim();
  if (!s) return headers;
  try {
    const h = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase().replace(/\.$/, '');
    if ((h === 'opencode.ai' || h.endsWith('.opencode.ai')) && !Object.keys(headers).some((k) => k.toLowerCase() === 'x-opencode-session')) {
      headers['x-opencode-session'] = OPENCODE_SESSION_ID;
    }
  } catch {}
  return headers;
}

const KEY_REDACT_RE =
  /(sk-[A-Za-z0-9_\-]{6,}|gsk_[A-Za-z0-9_\-]{12,}|hf_[A-Za-z0-9_\-]{12,}|pplx-[A-Za-z0-9_\-]{12,}|csk-[A-Za-z0-9_\-]{12,}|nvapi-[A-Za-z0-9_\-]{12,}|AIza[A-Za-z0-9_\-]{12,}|xai-[A-Za-z0-9_\-]{8,}|ghp_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|Bearer\s+[A-Za-z0-9._\-:+/=]{6,}|(?:Proxy-)?Authorization\s*:\s*Basic\s+[A-Za-z0-9+/=]{4,})/gi;
const URL_KEY_PARAM_RE = /([?&](?:api_key|apikey|key|token|access_token)=)[^&\s"'<>]+/gi;
const URL_USERINFO_PASS_RE = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^@\s/"'<>]+@/gi;
const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/|^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:[/?#]|$))/;

const MESSAGES = Object.freeze({
  en: Object.freeze({
    defaultProfileName: 'OpenAI-Compatible Primary',
    profileFallbackName: 'Profile {n}',
    missingModel: 'Please select or enter a Model ID first',
    missingApiKey: 'Please enter an API Key first (optional for local Ollama / LM Studio / vLLM)',
    testPrompt: 'Reply with only "OK".',
    invalidJson: 'Response is not valid JSON',
    emptyReplyLength: 'Model reached the output token limit without returning reply text',
    emptyReply: 'Model returned no reply content',
  }),
  vi: Object.freeze({
    defaultProfileName: 'Hồ sơ chính tương thích OpenAI',
    profileFallbackName: 'Hồ sơ {n}',
    missingModel: 'Hãy chọn hoặc nhập Model ID trước',
    missingApiKey: 'Hãy nhập API Key trước (tùy chọn với Ollama / LM Studio / vLLM cục bộ)',
    testPrompt: 'Chỉ trả lời "OK".',
    invalidJson: 'Phản hồi không phải JSON hợp lệ',
    emptyReplyLength: 'Model đã đạt giới hạn token đầu ra mà không trả về nội dung phản hồi',
    emptyReply: 'Model không trả về nội dung phản hồi',
  }),
});

function normalizeLocale(raw, fallback = 'en') {
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s || s === 'auto') return fallback;
  if (/^vi(?:\b|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';
  if (/^en(?:\b|-)/.test(s) || s === 'english') return 'en';
  return fallback;
}

function formatMsg(lang, key, params = null) {
  let raw = (MESSAGES[lang] || MESSAGES.en)[key] || MESSAGES.en[key] || key;
  if (params && typeof params === 'object') {
    raw = raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => (params[k] !== undefined ? String(params[k]) : m));
  }
  return raw;
}

function createManagedTimeoutSignal(timeoutMs) {
  const ctl = new AbortController();
  let timer = setTimeout(() => {
    timer = null;
    const err =
      typeof DOMException === 'function'
        ? new DOMException('The operation was aborted due to timeout', 'TimeoutError')
        : Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    ctl.abort(err);
  }, timeoutMs);
  if (timer && typeof timer.unref === 'function') timer.unref();
  return {
    signal: ctl.signal,
    cleanup() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

function composeAbortSignal(timeoutMs, externalSignal = null) {
  if (!externalSignal) return createManagedTimeoutSignal(timeoutMs);
  if (externalSignal.aborted) return { signal: externalSignal, cleanup() {} };
  const managed = createManagedTimeoutSignal(timeoutMs);
  const ctl = new AbortController();
  const cleanup = () => {
    managed.cleanup();
    try { managed.signal.removeEventListener('abort', onTimeoutAbort); } catch {}
    try { externalSignal.removeEventListener?.('abort', onExternalAbort); } catch {}
  };
  const onTimeoutAbort = () => { cleanup(); if (!ctl.signal.aborted) ctl.abort(managed.signal.reason); };
  const onExternalAbort = () => { cleanup(); if (!ctl.signal.aborted) ctl.abort(externalSignal.reason); };
  managed.signal.addEventListener('abort', onTimeoutAbort, { once: true });
  externalSignal.addEventListener?.('abort', onExternalAbort, { once: true });
  return { signal: ctl.signal, cleanup };
}

export function maskApiKey(rawKey) {
  const k = String(rawKey || '').trim();
  if (!k) return '';
  if (k.length <= 8) return '••••' + k.slice(-2);
  const dashIdx = k.indexOf('-');
  const prefix = k.slice(0, Math.min(4, dashIdx > 0 ? dashIdx + 1 : 3));
  return `${prefix}••••${k.slice(-4)}`;
}

export function redactSecrets(text, explicitKey = '') {
  let out = String(text || '')
    .replace(KEY_REDACT_RE, '***REDACTED***')
    .replace(URL_KEY_PARAM_RE, '$1***REDACTED***')
    .replace(URL_USERINFO_PASS_RE, '$1***REDACTED***@');
  const k = String(explicitKey || '').trim();
  if (k && k.length >= 4) {
    if (out.includes(k)) out = out.split(k).join('***REDACTED***');
    try {
      const encK = encodeURIComponent(k);
      if (encK !== k && encK.length >= 4 && out.includes(encK)) {
        out = out.split(encK).join('***REDACTED***');
      }
    } catch {}
  }
  return out;
}

function stripTrailingSlashes(p) {
  let s = String(p || '');
  while (s.endsWith('/')) s = s.slice(0, -1);
  return s;
}

export function validateUpstreamUrl(rawUrl, opts = {}) {
  let u = String(rawUrl || '').trim();
  if (!u) return { ok: true, url: DEFAULT_BASE_URL, isDefault: true, insecureHttp: false };

  if (!EXPLICIT_SCHEME_RE.test(u)) {
    const authority = u.split(/[/?#]/)[0].toLowerCase().replace(/^[^@]*@/, '');
    const bareHost = authority.startsWith('[') ? authority.slice(0, authority.indexOf(']') + 1) : authority.split(':')[0];
    const v4 = parseIpv4Octets(bareHost);
    const isLocalOrLan =
      isExplicitLoopbackHost(bareHost) ||
      Boolean(v4 && (v4[0] === 10 || (v4[0] === 192 && v4[1] === 168) || (v4[0] === 172 && v4[1] >= 16 && v4[1] <= 31)));
    u = (isLocalOrLan ? 'http://' : 'https://') + u;
  }

  try {
    const parsed = new URL(u);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'blocked-protocol', error: `Unsupported Base URL protocol: ${parsed.protocol}` };
    }
    const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (isBlockedSsrfHost(cleanHost)) {
      return { ok: false, reason: 'blocked-ssrf-host', error: 'Blocked Base URL host (SSRF protection)' };
    }
    if (parsed.port && BLOCKED_AI_PORTS.has(Number(parsed.port))) {
      return { ok: false, reason: 'blocked-port', error: `Blocked Base URL port: ${parsed.port}` };
    }
    const isLoopback = isExplicitLoopbackHost(cleanHost);
    const allowLan = opts?.allowPrivateIp === true || isLanModelEndpoint(parsed, opts?.allowInsecureHttp === true);
    if (!isLoopback && net.isIP(cleanHost) !== 0 && isPrivateOrReservedIp(cleanHost) && !allowLan) {
      return { ok: false, reason: 'blocked-private-ip', error: 'Blocked private or reserved IP address (SSRF protection)' };
    }
    const insecureHttp = Boolean(parsed.protocol === 'http:' && !isLoopback);
    if (insecureHttp && opts?.allowInsecureHttp !== true) {
      return {
        ok: false,
        reason: 'insecure-http',
        error: 'Plaintext http:// is blocked for non-loopback endpoints (use https:// or set allowInsecureHttp: true)',
      };
    }

    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    parsed.search = '';
    let pathname = stripTrailingSlashes(parsed.pathname);
    pathname = stripTrailingSlashes(pathname.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, ''));
    return { ok: true, url: `${parsed.origin}${pathname}`, isDefault: false, insecureHttp };
  } catch {
    return { ok: false, reason: 'invalid-url', error: 'Invalid Base URL format' };
  }
}

export function normalizeBaseUrl(rawUrl, opts = {}) {
  const checked = validateUpstreamUrl(rawUrl, opts);
  return checked.ok ? checked.url : DEFAULT_BASE_URL;
}

export function isKeylessAllowedEndpoint(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return false;
  try {
    const rawParsed = new URL(EXPLICIT_SCHEME_RE.test(raw) ? raw : `http://${raw}`);
    if (rawParsed.protocol !== 'http:' && rawParsed.protocol !== 'https:') return false;
    const host = rawParsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (isBlockedSsrfHost(host)) return false;
    if (rawParsed.port && BLOCKED_AI_PORTS.has(Number(rawParsed.port))) return false;
    if (
      host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0:0:0:0:0:0:0:1' ||
      host === 'host.docker.internal' || host === 'gateway.docker.internal'
    ) return true;
    if (/^(?:127|10)(?:\.\d{1,3}){3}$/.test(host)) return true;
    if (/^192\.168(?:\.\d{1,3}){2}$/.test(host)) return true;
    if (/^172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}$/.test(host)) return true;
    if (/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}$/.test(host)) return true;
    if (/^(?:f[cd][0-9a-f]{2}:|fe80:)/i.test(host)) return true;
    if (/\.(?:local|lan|internal|home|arpa)$/i.test(host)) return true;
    return !host.includes('.') && !host.includes(':');
  } catch {
    return false;
  }
}

export function sameUrlOrigin(u1, u2, opts = {}) {
  const a = validateUpstreamUrl(u1, opts);
  const b = validateUpstreamUrl(u2, opts);
  if (a.ok && b.ok) {
    try { return new URL(a.url).origin === new URL(b.url).origin; } catch { return false; }
  }
  try { return new URL(String(u1 || '').trim()).origin === new URL(String(u2 || '').trim()).origin; } catch { return false; }
}

export function extractMessageContentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const item of content) {
      if (typeof item === 'string') parts.push(item);
      else if (item && typeof item === 'object') {
        const text = item.text ?? item.content ?? item.value;
        if (typeof text === 'string') parts.push(text);
      }
    }
    return parts.join('');
  }
  return content == null ? '' : String(content);
}

function isOpenAiReasoningModel(model) {
  return /(?:^|\/)o[134](?:[-_.]|$)|gpt-5/i.test(String(model || '').trim());
}

export function chatSamplingParams(model, temperature, tokenLimit) {
  if (isOpenAiReasoningModel(model)) {
    return tokenLimit === undefined ? {} : { max_completion_tokens: tokenLimit };
  }
  return tokenLimit === undefined ? { temperature } : { temperature, max_tokens: tokenLimit };
}

export function buildNoThinkingParams(model, baseUrl = '') {
  const m = String(model || '').trim().toLowerCase();
  if (!m) return null;
  const isOllamaPort = /:11434(?:\/|$)/.test(String(baseUrl || ''));
  if (/qwen3|qwq|qwen/i.test(m)) {
    return {
      enable_thinking: false,
      chat_template_kwargs: { enable_thinking: false },
      ...(isOllamaPort ? { reasoning_effort: 'none' } : {}),
    };
  }
  if (/glm|zhipu|deepseek|doubao|kimi|moonshot/i.test(m)) return { thinking: { type: 'disabled' } };
  if (isOpenAiReasoningModel(m) || /reasoning/i.test(m)) return { reasoning_effort: 'low' };
  if (isOllamaPort && /r1|think|nemotron/i.test(m)) return { reasoning_effort: 'none' };
  return null;
}

function stripThinkTags(text) {
  let s = String(text || '');
  if (s.includes('<') && /<think/i.test(s)) {
    s = s.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
    if (/<think\b/i.test(s) && !/<\/think>/i.test(s)) s = s.replace(/<think\b[\s\S]*$/i, '');
  }
  return s.trim();
}

function readJsonFileSafe(filePath) {
  try {
    const resolved = assertNoSymlink(filePath);
    if (!fs.lstatSync(resolved).isFile()) return null;
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export class AiProfileStore {
  constructor(options = {}) {
    const homeDir = options.homeDir || os.homedir();
    const defaultDataDir = path.join(homeDir, '.gemini', 'antigravity', 'sidecar_data', 'agy-prism-studio');
    const explicitPath = options.configPath || options.configFile || '';
    const usingDefaultLocation = !explicitPath && !options.configDir;

    this.configPath = explicitPath
      ? path.resolve(explicitPath)
      : options.configDir
      ? path.join(path.resolve(options.configDir), 'ai-profiles.json')
      : path.join(defaultDataDir, 'ai-profiles.json');
    this.configFile = this.configPath;

    const legacyPaths = [path.join(path.dirname(this.configPath), 'thought-translator', 'config.json')];
    if (Array.isArray(options.legacyConfigPaths)) {
      for (const lp of options.legacyConfigPaths) {
        if (typeof lp === 'string' && lp.trim()) legacyPaths.push(path.resolve(lp.trim()));
      }
    }
    if (usingDefaultLocation) {
      const legacyCfgDir = path.join(homeDir, '.gemini', 'config');
      legacyPaths.push(
        path.join(legacyCfgDir, 'agy-prism-studio-thought.json'),
        path.join(legacyCfgDir, 'obsidian-prism-thought.json')
      );
    }
    this._legacyConfigPaths = legacyPaths;

    this._hasCustomFetch = typeof options.fetchImpl === 'function';
    this.fetchImpl = this._hasCustomFetch ? options.fetchImpl : globalThis.fetch;
    this._dnsLookup = typeof options.dnsLookup === 'function' ? options.dnsLookup : null;
    this._allowInsecureHttp = options.allowInsecureHttp === true;
    this._allowPrivateIp = options.allowPrivateIp === true;
    this._defaultTimeoutMs =
      Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
        ? Number(options.timeoutMs)
        : DEFAULT_REQUEST_TIMEOUT_MS;
    this._getLanguage = typeof options.getLanguage === 'function' ? options.getLanguage : null;
    this._defaultLanguage =
      typeof (options.language || options.lang) === 'string' ? String(options.language || options.lang).trim() : '';
    this._store = null;
  }

  _resolveLang(input = null) {
    const direct =
      input && typeof input === 'object' ? input.lang || input.targetLang || input.locale : typeof input === 'string' ? input : '';
    if (direct && String(direct).trim()) return normalizeLocale(direct, 'en');
    if (this._getLanguage) {
      try {
        const cfgLang = this._getLanguage();
        if (cfgLang) return normalizeLocale(cfgLang, 'en');
      } catch {}
    }
    return normalizeLocale(this._defaultLanguage, 'en');
  }

  _msg(key, input = null, params = null) {
    return formatMsg(this._resolveLang(input), key, params);
  }

  _defaultStore() {
    return {
      version: 1,
      activeProfileId: 'default',
      profiles: [{
        id: 'default',
        name: this._msg('defaultProfileName'),
        baseUrl: DEFAULT_BASE_URL,
        apiKey: '',
        model: DEFAULT_MODEL,
      }],
    };
  }

  _normalizeStore(raw = {}) {
    const def = this._defaultStore();
    const profiles = [];
    const seen = new Set();
    for (const item of Array.isArray(raw?.profiles) ? raw.profiles : []) {
      if (!item || typeof item !== 'object') continue;
      const id =
        String(item.id || `p_${profiles.length + 1}`).replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 36) ||
        `p_${profiles.length + 1}`;
      if (seen.has(id)) continue;
      seen.add(id);

      const rawBaseUrl = typeof item.baseUrl === 'string' ? item.baseUrl.trim() : '';
      const allowHttp = Boolean(item.allowInsecureHttp ?? raw.allowInsecureHttp ?? this._allowInsecureHttp);
      const checkedUrl = validateUpstreamUrl(rawBaseUrl, {
        allowInsecureHttp: allowHttp,
        allowPrivateIp: this._allowPrivateIp,
      });
      const preservedError = !rawBaseUrl && typeof item.baseUrlError === 'string' ? item.baseUrlError.trim() : '';
      const fallbackName = this._msg('profileFallbackName', null, { n: profiles.length + 1 });
      const rec = {
        id,
        name: String(item.name || fallbackName).trim().slice(0, 48) || fallbackName,
        baseUrl: checkedUrl.ok && !preservedError ? checkedUrl.url : '',
        apiKey: typeof item.apiKey === 'string' ? item.apiKey.trim() : '',
        model: String(item.model || '').trim().slice(0, 120),
        ...(typeof item.allowInsecureHttp === 'boolean' ? { allowInsecureHttp: item.allowInsecureHttp } : {}),
      };
      if (!checkedUrl.ok) rec.baseUrlError = checkedUrl.error;
      else if (preservedError) rec.baseUrlError = preservedError;
      profiles.push(rec);
      if (profiles.length >= MAX_PROFILES) break;
    }

    if (!profiles.length) profiles.push(...def.profiles);
    const activeProfileId = profiles.some((p) => p.id === raw?.activeProfileId) ? raw.activeProfileId : profiles[0].id;
    return {
      version: 1,
      activeProfileId,
      profiles,
      ...(typeof raw?.allowInsecureHttp === 'boolean' ? { allowInsecureHttp: raw.allowInsecureHttp } : {}),
    };
  }

  loadStore() {
    if (this._store) return this._store;
    const primary = readJsonFileSafe(this.configPath);
    if (primary && Array.isArray(primary.profiles) && primary.profiles.length > 0) {
      this._store = this._normalizeStore(primary);
      return this._store;
    }
    // Read-only fallback to legacy Thought Translator config when ai-profiles.json does not exist yet
    for (const legacyPath of this._legacyConfigPaths) {
      const legacy = readJsonFileSafe(legacyPath);
      if (legacy && Array.isArray(legacy.profiles) && legacy.profiles.length > 0) {
        this._store = this._normalizeStore(legacy);
        return this._store;
      }
    }
    this._store = this._defaultStore();
    return this._store;
  }

  getSanitizedConfig() {
    const store = this.loadStore();
    return {
      ok: true,
      activeProfileId: store.activeProfileId,
      profiles: store.profiles.map((p) => ({
        id: p.id,
        name: p.name,
        baseUrl: p.baseUrl,
        ...(p.baseUrlError ? { baseUrlError: p.baseUrlError } : {}),
        model: p.model,
        hasApiKey: Boolean(p.apiKey),
        keylessAllowed: isKeylessAllowedEndpoint(p.baseUrl),
        maskedKey: maskApiKey(p.apiKey),
      })),
    };
  }

  _persistStore(store) {
    try {
      atomicWriteFileExclusiveSync(this.configPath, JSON.stringify(store, null, 2) + '\n', 0o600);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: redactSecrets(err?.message || String(err)) };
    }
  }

  saveConfig(input = {}) {
    const prev = this.loadStore();
    const prevMap = new Map(prev.profiles.map((p) => [p.id, p]));
    const nextRaw = {
      activeProfileId: input?.activeProfileId ?? prev.activeProfileId,
      profiles: Array.isArray(input?.profiles)
        ? input.profiles.map((p) => {
            const old = prevMap.get(p?.id);
            const rawKey = typeof p?.apiKey === 'string' ? p.apiKey.trim() : '';
            const nextAllow =
              p?.allowInsecureHttp !== undefined
                ? { allowInsecureHttp: Boolean(p.allowInsecureHttp) }
                : typeof old?.allowInsecureHttp === 'boolean'
                ? { allowInsecureHttp: old.allowInsecureHttp }
                : {};
            const allowHttp = Boolean(
              nextAllow.allowInsecureHttp ?? input?.allowInsecureHttp ?? prev.allowInsecureHttp ?? this._allowInsecureHttp
            );
            const urlOpts = { allowInsecureHttp: allowHttp, allowPrivateIp: this._allowPrivateIp };
            const originMatches = Boolean(old && sameUrlOrigin(p?.baseUrl, old.baseUrl, urlOpts));
            const isMaskedOrBlank = !rawKey || rawKey.includes('••••');
            const keepOld = Boolean(
              old && originMatches && (rawKey.includes('••••') || (!rawKey && p?.keepExistingKey !== false))
            );
            return {
              id: p?.id,
              name: p?.name,
              baseUrl: p?.baseUrl,
              model: p?.model,
              apiKey: keepOld ? old.apiKey : isMaskedOrBlank ? '' : rawKey,
              ...nextAllow,
            };
          })
        : prev.profiles,
      ...(input?.allowInsecureHttp !== undefined
        ? { allowInsecureHttp: Boolean(input.allowInsecureHttp) }
        : typeof prev.allowInsecureHttp === 'boolean'
        ? { allowInsecureHttp: prev.allowInsecureHttp }
        : {}),
    };

    const normalized = this._normalizeStore(nextRaw);
    if (Array.isArray(input?.profiles)) {
      const activeProf = normalized.profiles.find((p) => p.id === normalized.activeProfileId);
      const invalidProf = activeProf?.baseUrlError ? activeProf : normalized.profiles.find((p) => p.baseUrlError);
      if (invalidProf?.baseUrlError) {
        return { ...this.getSanitizedConfig(), ok: false, error: invalidProf.baseUrlError };
      }
    }

    const persisted = this._persistStore(normalized);
    if (persisted.ok === false) {
      return { ...this.getSanitizedConfig(), ok: false, error: persisted.error || 'Failed to persist AI profiles' };
    }
    this._store = normalized;
    return this.getSanitizedConfig();
  }

  _resolveEffectiveCredentials(input = {}) {
    const store = this.loadStore();
    const targetId = input?.profileId || store.activeProfileId;
    const saved = store.profiles.find((p) => p.id === targetId) || store.profiles[0];
    const hasInputUrl = typeof input?.baseUrl === 'string' && input.baseUrl.trim() !== '';
    const allowHttp = Boolean(
      input?.allowInsecureHttp ?? saved?.allowInsecureHttp ?? store.allowInsecureHttp ?? this._allowInsecureHttp
    );
    const urlOpts = { allowInsecureHttp: allowHttp, allowPrivateIp: this._allowPrivateIp };

    let baseUrl = DEFAULT_BASE_URL;
    let baseUrlError = '';
    if (hasInputUrl) {
      const checked = validateUpstreamUrl(input.baseUrl, urlOpts);
      if (checked.ok) baseUrl = checked.url;
      else { baseUrl = ''; baseUrlError = checked.error || 'Blocked Base URL'; }
    } else if (saved?.baseUrlError) {
      baseUrl = '';
      baseUrlError = saved.baseUrlError;
    } else {
      const checked = validateUpstreamUrl(saved?.baseUrl || '', urlOpts);
      if (checked.ok) baseUrl = checked.url;
      else { baseUrl = ''; baseUrlError = checked.error || 'Blocked Base URL'; }
    }

    const rawKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : '';
    let canReuseSavedKey = Boolean(saved?.apiKey);
    if (hasInputUrl && canReuseSavedKey) {
      if (!baseUrl) {
        canReuseSavedKey = false;
      } else {
        try {
          const savedChecked = validateUpstreamUrl(saved?.baseUrl || '', urlOpts);
          if (!savedChecked.ok || new URL(baseUrl).origin !== new URL(savedChecked.url).origin) {
            canReuseSavedKey = false;
          }
        } catch {
          canReuseSavedKey = false;
        }
      }
    }

    const apiKey = rawKey && !rawKey.includes('••••') ? rawKey : canReuseSavedKey ? saved.apiKey : '';
    const model = String(input?.model || saved?.model || '').trim();
    return { baseUrl, baseUrlError, apiKey, model, allowInsecureHttp: allowHttp, store };
  }

  async _readResponseTextBounded(res, maxBytes = MAX_RESPONSE_BYTES) {
    if (res?.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          total += buf.byteLength;
          if (total > maxBytes) {
            try { await reader.cancel(); } catch {}
            throw new Error('Upstream response exceeded size limit');
          }
          chunks.push(buf);
        }
      } finally {
        try { reader.releaseLock(); } catch {}
      }
      return Buffer.concat(chunks, total).toString('utf8');
    }
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('Upstream response exceeded size limit');
    }
    return text;
  }

  async _request(url, opts = {}) {
    let parsed;
    try {
      parsed = new URL(String(url || ''));
    } catch {
      throw new Error('Invalid request URL');
    }
    const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    const allowHttp = opts?.allowInsecureHttp === true || this._allowInsecureHttp;
    if (isRemoteInsecureHttpWithCredentials(parsed, '', opts?.headers, allowHttp)) {
      throw new Error(REMOTE_HTTP_CREDENTIALS_ERROR);
    }
    if (parsed.protocol === 'http:' && !isExplicitLoopbackHost(cleanHost) && !allowHttp) {
      throw new Error('Plaintext http:// is blocked for non-loopback endpoints');
    }

    const useCustomFetch =
      this._hasCustomFetch || (typeof this.fetchImpl === 'function' && this.fetchImpl !== globalThis.fetch);
    const safety = await verifyOutboundUrlSafety(url, {
      dnsLookup: this._dnsLookup,
      skipDnsLookup: useCustomFetch && !this._dnsLookup,
      allowPrivateIp: this._allowPrivateIp,
      allowInsecureHttp: allowHttp,
    });
    if (useCustomFetch && !this.fetchImpl) throw new Error('Fetch unavailable in runtime');

    const { timeoutMs, allowInsecureHttp: _unusedAllowHttp, ...fetchOpts } = opts && typeof opts === 'object' ? opts : {};
    const nextHeaders = fetchOpts.headers && typeof fetchOpts.headers === 'object'
      ? applyProviderCompatHeaders({ ...fetchOpts.headers }, url)
      : applyProviderCompatHeaders({}, url);
    const safeInit = { ...fetchOpts, ...(Object.keys(nextHeaders).length ? { headers: nextHeaders } : {}), redirect: 'error' };
    const managedTimeout =
      timeoutMs !== undefined && Number(timeoutMs) > 0
        ? composeAbortSignal(Number(timeoutMs), safeInit.signal || null)
        : !safeInit.signal
        ? createManagedTimeoutSignal(this._defaultTimeoutMs)
        : null;
    if (managedTimeout) safeInit.signal = managedTimeout.signal;

    try {
      if (useCustomFetch) return await this.fetchImpl(url, safeInit);
      return await pinnedOutboundRequest(url, safeInit, {
        safety,
        dnsLookup: this._dnsLookup,
        allowPrivateIp: this._allowPrivateIp,
        allowInsecureHttp: allowHttp,
      });
    } finally {
      if (managedTimeout) managedTimeout.cleanup();
    }
  }

  async fetchModels(input = {}) {
    const { baseUrl, baseUrlError, apiKey, allowInsecureHttp } = this._resolveEffectiveCredentials(input);
    if (baseUrlError) return { ok: false, error: baseUrlError };
    if (!this.fetchImpl) return { ok: false, error: 'Fetch unavailable in runtime' };

    const headers = applyProviderCompatHeaders(
      { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      baseUrl
    );
    const t0 = Date.now();
    const reqTimeout = createManagedTimeoutSignal(12_000);
    try {
      const reqOpts = { method: 'GET', headers, redirect: 'error', allowInsecureHttp, signal: reqTimeout.signal };
      let res = await this._request(/\/models$/i.test(baseUrl) ? baseUrl : `${baseUrl}/models`, reqOpts);
      let latencyMs = Date.now() - t0;
      let text = await this._readResponseTextBounded(res, MAX_RESPONSE_BYTES);
      const isBareBase = !/\/models$/i.test(baseUrl) && (() => {
        try { return new URL(baseUrl).pathname.replace(/\/+$/, '') === ''; } catch { return false; }
      })();
      if (res.status === 404 && isBareBase) {
        const fbRes = await this._request(`${baseUrl}/v1/models`, reqOpts).catch(() => null);
        if (fbRes) {
          const fbText = await this._readResponseTextBounded(fbRes, MAX_RESPONSE_BYTES).catch(() => '');
          latencyMs = Date.now() - t0;
          if (fbRes.ok) { res = fbRes; text = fbText; }
        }
      }
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, error: `HTTP ${res.status}: ${redactSecrets(text.slice(0, 220), apiKey)}` };
      }
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return { ok: false, status: res.status, latencyMs, error: 'Invalid JSON from /models endpoint' };
      }
      const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : Array.isArray(body) ? body : [];
      const models = Array.from(
        new Set(
          list
            .map((m) => (typeof m === 'string' ? m : m?.id || m?.name || ''))
            .map((s) => String(s).replace(/^models\//, '').trim())
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b));
      return { ok: true, status: res.status, latencyMs, count: models.length, models };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - t0, error: redactSecrets(err?.message || String(err), apiKey) };
    } finally {
      reqTimeout.cleanup();
    }
  }

  async testConnection(input = {}) {
    const lang = this._resolveLang(input);
    const { baseUrl, baseUrlError, apiKey, model, allowInsecureHttp } = this._resolveEffectiveCredentials(input);
    if (baseUrlError) return { ok: false, model, error: baseUrlError };
    if (!model) return { ok: false, code: 'MISSING_MODEL', error: formatMsg(lang, 'missingModel') };
    if (!apiKey && !isKeylessAllowedEndpoint(baseUrl)) {
      return { ok: false, code: 'MISSING_API_KEY', error: formatMsg(lang, 'missingApiKey') };
    }
    if (!this.fetchImpl) return { ok: false, error: 'Fetch unavailable' };

    const headers = applyProviderCompatHeaders(
      { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      baseUrl
    );
    const noThinkParams = buildNoThinkingParams(model, baseUrl);
    const reqTimeout = createManagedTimeoutSignal(15_000);
    const sendTest = (includeNoThink) => {
      const payload = {
        model,
        stream: false,
        ...chatSamplingParams(model, 0.2, 160),
        messages: [{ role: 'user', content: formatMsg(lang, 'testPrompt') }],
        ...(includeNoThink && noThinkParams ? noThinkParams : {}),
      };
      return this._request(/\/chat\/completions$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        redirect: 'error',
        allowInsecureHttp,
        body: JSON.stringify(payload),
        signal: reqTimeout.signal,
      });
    };

    const t0 = Date.now();
    try {
      let res = await sendTest(Boolean(noThinkParams));
      if (!res.ok && noThinkParams && (res.status === 400 || res.status === 422)) {
        try { await res.body?.cancel?.(); } catch {}
        res = await sendTest(false);
      }
      const latencyMs = Date.now() - t0;
      const text = await this._readResponseTextBounded(res, MAX_RESPONSE_BYTES);
      if (!res.ok) {
        return { ok: false, status: res.status, latencyMs, model, error: `HTTP ${res.status}: ${redactSecrets(text.slice(0, 240), apiKey)}` };
      }
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        return { ok: false, code: 'INVALID_JSON', status: res.status, latencyMs, model, error: formatMsg(lang, 'invalidJson') };
      }
      const replyRaw =
        extractMessageContentText(data?.choices?.[0]?.message?.content) ||
        extractMessageContentText(data?.choices?.[0]?.text);
      const reply = stripThinkTags(replyRaw).slice(0, 80);
      if (!reply) {
        const reason = data?.choices?.[0]?.finish_reason;
        const code = reason === 'length' ? 'EMPTY_REPLY_LENGTH' : 'EMPTY_REPLY';
        return { ok: false, code, status: res.status, latencyMs, model, error: formatMsg(lang, reason === 'length' ? 'emptyReplyLength' : 'emptyReply') };
      }
      return { ok: true, status: res.status, latencyMs, model, reply };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - t0, model, error: redactSecrets(err?.message || String(err), apiKey) };
    } finally {
      reqTimeout.cleanup();
    }
  }

  dispose() {
    this._store = null;
  }
}

export function createAiProfileStore(options = {}) {
  return new AiProfileStore(options);
}

export default createAiProfileStore;
