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
  applyProviderCompatHeaders,
  buildNoThinkingParams,
  chatSamplingParams,
  extractMessageContentText,
  isKeylessAllowedEndpoint,
  sameUrlOrigin,
} from './ai-profile-store.mjs';
import {
  buildSuggesterSystemPrompt,
  cleanAuxContext,
  curateChatModelList,
  detectConversationLang,
  parseSingleSuggestion,
  parseSuggestions,
  redactWithKeys,
  sanitizeConversationTurns,
  shouldSilenceByAssistantTail,
} from './suggester-llm-adapter.mjs';

export {
  curateChatModelList,
  detectConversationLang,
  parseSingleSuggestion,
  parseSuggestions,
  sanitizeConversationTurns,
  shouldSilenceByAssistantTail,
};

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

const MAX_CACHE_ENTRIES = 32;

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
    this.configFile = options.configFile || options.configPath || path.join(configDir, 'agy-prism-studio-suggester.json');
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
    const draft = cleanAuxContext(input?.draft, 1200, secretKeys);
    const contextText = cleanAuxContext(input?.contextText, 2400, secretKeys);
    const rawChanged = Array.isArray(input?.changedFiles)
      ? input.changedFiles.filter((x) => typeof x === 'string').join(', ')
      : input?.changedFiles;
    const changedFiles = cleanAuxContext(rawChanged, 480, secretKeys);
    if (!turns.length && !draft && !contextText && !changedFiles) {
      return { ok: false, errorCode: 'empty_conversation', reason: 'empty-conversation', error: 'No conversation history yet' };
    }

    const detectedLang = detectConversationLang(
      turns.length ? turns : [{ role: 'user', text: draft || contextText || changedFiles }],
      input?.lang || 'en'
    );
    const forceRefresh = Boolean(input?.forceRefresh);
    const cacheSeed = JSON.stringify({
      v: 14,
      turns,
      draft,
      contextText,
      changedFiles,
      lang: detectedLang,
      engine: `${ai.baseUrl}|${ai.model}`,
    });
    const cacheKey = crypto.createHash('sha256').update(cacheSeed).digest('hex').slice(0, 24);

    if (!forceRefresh) {
      const hit = this._getCache(cacheKey, cfg.ttlMinutes);
      const hitList = Array.isArray(hit?.suggestions) && hit.suggestions.length
        ? hit.suggestions.slice(0, 3)
        : typeof hit?.suggestion === 'string' && hit.suggestion.trim()
        ? [hit.suggestion.trim()]
        : [];
      if (hitList.length) {
        return {
          ok: true,
          suggestions: hitList,
          suggestion: hitList[0] || '',
          engine: 'ai',
          model: hit.model || ai.model,
          profileName: hit.profileName || ai.profileName,
          lang: detectedLang,
          cached: true,
        };
      }
    }

    const reqId = String(input?.requestId || `sug_${Date.now()}`).trim();
    const prevCtl = this._inflight.get(reqId);
    if (prevCtl) {
      try { prevCtl.abort(); } catch {}
    }
    const abortCtl = new AbortController();
    this._inflight.set(reqId, abortCtl);
    const timeoutTimer = setTimeout(() => {
      try { abortCtl.abort(new Error('Suggest request timed out')); } catch {}
    }, 15000);
    if (timeoutTimer.unref) timeoutTimer.unref();

    try {
      const label = detectedLang === 'vi' ? 'Vietnamese (Tiếng Việt)' : 'English';
      const transcript = turns.length
        ? `<conversation_transcript>\n${turns.map((t) => `${t.role === 'user' ? '[User]' : '[Assistant]'}: ${t.text}`).join('\n')}\n</conversation_transcript>`
        : '';
      const userContent = [
        transcript,
        changedFiles && `<changed_files>\n${changedFiles}\n</changed_files>`,
        contextText && `<workspace_context>\n${contextText}\n</workspace_context>`,
        draft && `<current_draft>\n${draft}\n</current_draft>`,
        `[SAMPLING_INSTRUCTION — DO NOT ANSWER AS ASSISTANT]\nOutput ONE short grounded user follow-up prompt in ${label} (2-12 words, no quotes, no trailing period) or reply NOTHING.`,
      ].filter(Boolean).join('\n\n');
      const chatMessages = [
        { role: 'system', content: buildSuggesterSystemPrompt(detectedLang) },
        { role: 'user', content: userContent },
      ];

      const headers = applyProviderCompatHeaders(
        {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(ai.apiKey ? { Authorization: `Bearer ${ai.apiKey}` } : {}),
        },
        ai.baseUrl
      );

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
        try { await res.body?.cancel?.(); } catch {}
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
        return { ok: false, errorCode: 'no_suggestions', reason: 'no-clear-step' };
      }
      const suggestion = parseSingleSuggestion(rawContent);
      if (!suggestion) {
        return { ok: false, errorCode: 'no_suggestions', reason: 'empty-suggestion', error: 'Model returned empty suggestion' };
      }
      const suggestions = [suggestion];

      this._setCache(cacheKey, {
        suggestions,
        suggestion,
        engine: 'ai',
        model: targetModel,
        profileName: ai.profileName,
      });

      return {
        ok: true,
        suggestions,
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
