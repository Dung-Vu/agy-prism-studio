// AGY Prism Studio lazy lifecycle manager for channel-specific local backend services (Omni / Sidebar / Wallpaper / Suggester / AI Profile Store)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PKG_VERSION, SIDEBAR_BINDING } from './constants.mjs';
import { ComposerDraftsStore, purgeComposerDraftsFileSync } from './composer-drafts-store.mjs';

export class ChannelServiceManager {
  constructor({
    rootDir = '',
    getCdp = () => null,
    log = () => {},
    pickActiveSidebarHostEntry = () => null,
    onOmniServerStarted = null,
    onSidebarServiceStarted = null,
    omniExecHooks = null,
    sidebarService = null,
    aiProfileStore = null,
    wallpaperService = null,
    suggesterService = null,
    composerDraftsStore = null,
  } = {}) {
    this._rootDir = rootDir;
    this._getCdp = getCdp;
    this._log = log;
    this._pickActiveSidebarHostEntry = pickActiveSidebarHostEntry;
    this._onOmniServerStarted = onOmniServerStarted;
    this._onSidebarServiceStarted = onSidebarServiceStarted;
    this._omniExecHooks = omniExecHooks;

    this.omniServer = null;
    this._omniServerPromise = null;
    this._omniStopped = false;
    this.sidebarService = sidebarService;
    this._sidebarServicePromise = null;
    this._sidebarStopped = false;
    this._lazyAiProfileStore = aiProfileStore;
    this._aiProfileStorePromise = null;
    this._lazyWallpaperService = wallpaperService;
    this._wallpaperServicePromise = null;
    this._wallpaperStopped = false;
    this._lazySuggesterService = suggesterService;
    this._suggesterServicePromise = null;
    this._suggesterStopped = false;
    this._injectedComposerDraftsStore = composerDraftsStore;
    this._lazyComposerDraftsStore = null;
    this._composerDraftsStopped = false;
    this._composerDraftsPurgePromise = null;
    this._disposing = false;
  }

  setRootDir(dir) {
    this._rootDir = dir;
  }

  markStarted() {
    this._disposing = false;
    this._omniStopped = false;
    this._sidebarStopped = false;
    this._wallpaperStopped = false;
    this._suggesterStopped = false;
    this._composerDraftsStopped = false;
  }

  markStopping() {
    this._disposing = true;
    this._omniStopped = true;
    this._sidebarStopped = true;
    this._wallpaperStopped = true;
    this._suggesterStopped = true;
    this._composerDraftsStopped = true;
  }

  getSidebarServerMeta() {
    const cdp = this._getCdp?.();
    return {
      binding: SIDEBAR_BINDING,
      version: cdp?.PLUGIN_VERSION || PKG_VERSION,
      schemaVersion: 2,
      serviceReady:
        !this._sidebarStopped &&
        typeof this.sidebarService?.handleRpc === 'function' &&
        !this.sidebarService.getBootDiagnostic?.(),
    };
  }

  async ensureAiProfileStore() {
    if (this._suggesterStopped) return null;
    if (this._lazyAiProfileStore) return this._lazyAiProfileStore;
    if (this._aiProfileStorePromise) return this._aiProfileStorePromise;
    this._aiProfileStorePromise = (async () => {
      const localPath = this._rootDir
        ? path.join(this._rootDir, 'vendor', 'prompt-suggester', 'ai-profile-store.mjs')
        : '';
      const modHref =
        localPath && fs.existsSync(localPath)
          ? pathToFileURL(localPath).href
          : new URL('../../vendor/prompt-suggester/ai-profile-store.mjs', import.meta.url).href;
      const mod = await import(modHref);
      const factory = mod?.createAiProfileStore;
      const Ctor = mod?.AiProfileStore;
      if (this._suggesterStopped) return null;
      const opts = {
        getLanguage: () => this._getCdp?.()?.readConfig?.()?.language || '',
        allowInsecureHttp: false,
        allowPrivateIp: false,
      };
      const store = typeof factory === 'function'
        ? factory(opts)
        : typeof Ctor === 'function'
          ? new Ctor(opts)
          : null;
      if (!store) return null;
      if (this._suggesterStopped) {
        try {
          if (typeof store.dispose === 'function') await store.dispose();
        } catch {}
        return null;
      }
      this._lazyAiProfileStore = store;
      return store;
    })();
    try {
      return await this._aiProfileStorePromise;
    } finally {
      this._aiProfileStorePromise = null;
    }
  }

  async ensureWallpaperService() {
    if (this._wallpaperStopped) return null;
    if (this._lazyWallpaperService) return this._lazyWallpaperService;
    if (this._wallpaperServicePromise) return this._wallpaperServicePromise;
    this._wallpaperServicePromise = (async () => {
      const svcPath = path.join(this._rootDir, 'vendor', 'wallpaper', 'wallpaper-service.mjs');
      if (!fs.existsSync(svcPath)) return null;
      const mod = await import(pathToFileURL(svcPath).href);
      const factory = mod?.createWallpaperService || mod?.default;
      if (this._wallpaperStopped || typeof factory !== 'function') return null;
      const svc = factory({ logger: (m) => this._log(m) });
      if (this._wallpaperStopped) {
        try {
          if (typeof svc?.dispose === 'function') await svc.dispose();
        } catch {}
        return null;
      }
      this._lazyWallpaperService = svc;
      return svc;
    })();
    try {
      return await this._wallpaperServicePromise;
    } finally {
      this._wallpaperServicePromise = null;
    }
  }

  async ensureSuggesterService() {
    if (this._suggesterStopped) return null;
    if (this._lazySuggesterService) return this._lazySuggesterService;
    if (this._suggesterServicePromise) return this._suggesterServicePromise;
    this._suggesterServicePromise = (async () => {
      const svcPath = path.join(this._rootDir, 'vendor', 'prompt-suggester', 'suggester-service.mjs');
      if (!fs.existsSync(svcPath)) return null;
      const mod = await import(pathToFileURL(svcPath).href);
      const factory = mod?.createPromptSuggesterService || mod?.default;
      if (this._suggesterStopped || typeof factory !== 'function') return null;
      const svc = factory({ getAiProfileStore: () => this.ensureAiProfileStore() });
      if (this._suggesterStopped) {
        try {
          if (typeof svc?.dispose === 'function') await svc.dispose();
        } catch {}
        return null;
      }
      this._lazySuggesterService = svc;
      return svc;
    })();
    try {
      return await this._suggesterServicePromise;
    } finally {
      this._suggesterServicePromise = null;
    }
  }

  async ensureSidebarService() {
    if (this._sidebarStopped) return null;
    if (this.sidebarService) return this.sidebarService;
    if (this._sidebarServicePromise) return this._sidebarServicePromise;
    this._sidebarServicePromise = (async () => {
      const svcPath = path.join(this._rootDir, 'vendor', 'sidebar-studio', 'sidebar-service.mjs');
      if (!fs.existsSync(svcPath)) return null;
      const mod = await import(pathToFileURL(svcPath).href);
      const Ctor = mod?.SidebarStudioService || mod?.default;
      if (this._sidebarStopped || typeof Ctor !== 'function') return null;

      let hostAdapter = null;
      const adapterPath = path.join(this._rootDir, 'vendor', 'sidebar-studio', 'live-host-adapter.mjs');
      if (fs.existsSync(adapterPath)) {
        try {
          const adapterMod = await import(pathToFileURL(adapterPath).href);
          if (typeof adapterMod?.createLiveHostAdapter === 'function') {
            hostAdapter = adapterMod.createLiveHostAdapter({
              logger: (m) => this._log(m),
              evaluateInHost: async (expr, timeoutMs = 4500) => {
                const entry = this._pickActiveSidebarHostEntry();
                if (!entry || entry.session.closed) return { ok: false, error: 'no-verified-host-window' };
                return entry.session.evaluate(expr, true, timeoutMs);
              },
            });
          }
        } catch {}
      }

      if (this._sidebarStopped) return null;
      const svc = new Ctor({
        logger: (m) => this._log(m),
        hostAdapter,
        getLanguage: () => this._getCdp?.()?.readConfig?.()?.language || '',
      });
      if (this._sidebarStopped) {
        try { await svc.dispose?.(); } catch {}
        return null;
      }
      this.sidebarService = svc;
      this._onSidebarServiceStarted?.(svc);
      return svc;
    })();
    try {
      return await this._sidebarServicePromise;
    } finally {
      this._sidebarServicePromise = null;
    }
  }

  async ensureOmniServer() {
    if (this._omniStopped) return null;
    if (this.omniServer && this.omniServer.running) return this.omniServer;
    if (this._omniServerPromise) return this._omniServerPromise;
    this._omniServerPromise = (async () => {
      const omniPath = this._rootDir ? path.join(this._rootDir, 'vendor', 'omni-viewer', 'omni-server.mjs') : '';
      const modHref =
        omniPath && fs.existsSync(omniPath)
          ? pathToFileURL(omniPath).href
          : new URL('../../vendor/omni-viewer/omni-server.mjs', import.meta.url).href;
      const { OmniServer } = await import(modHref);
      if (this._omniStopped) return null;
      const srv = new OmniServer({ rootDir: this._rootDir, execHooks: this._omniExecHooks });
      await srv.start();
      if (this._omniStopped) {
        await srv.stop?.().catch?.(() => {});
        return null;
      }
      this.omniServer = srv;
      this._onOmniServerStarted?.(srv);
      return srv;
    })();
    try {
      return await this._omniServerPromise;
    } finally {
      this._omniServerPromise = null;
    }
  }

  async stopOmniServer() {
    if (this._omniServerPromise) {
      await this._omniServerPromise.catch(() => null);
    }
    if (!this.omniServer) return;
    const oldSrv = this.omniServer;
    this.omniServer = null;
    this._omniServerPromise = null;
    await oldSrv.stop?.().catch?.(() => {});
  }

  ensureComposerDraftsStore() {
    if (this._disposing || this._composerDraftsStopped) return null;
    if (this._injectedComposerDraftsStore) return this._injectedComposerDraftsStore;
    const cfg = this._getCdp?.()?.readConfig?.();
    if (cfg && cfg.composerDrafts !== 'on' && cfg.composerDrafts !== true) return null;
    if (!this._lazyComposerDraftsStore) this._lazyComposerDraftsStore = new ComposerDraftsStore();
    return this._lazyComposerDraftsStore;
  }

  async shutdownComposerDrafts() {
    const store = this._injectedComposerDraftsStore || this._lazyComposerDraftsStore;
    this._lazyComposerDraftsStore = null;
    if (store) {
      try {
        await (store.shutdown?.() ?? store.flush?.());
      } catch {}
    }
    if (this._composerDraftsPurgePromise) {
      await this._composerDraftsPurgePromise.catch(() => {});
    }
  }

  releaseComposerDraftsOnOff({ purge = false, onCleared = null } = {}) {
    this._composerDraftsStopped = true;
    const store = this._injectedComposerDraftsStore || this._lazyComposerDraftsStore;
    this._lazyComposerDraftsStore = null;
    try { onCleared?.(); } catch {}
    try { this._getCdp?.()?.clearComposerDraftsMemCache?.(); } catch {}
    if (!purge) {
      try { store?.dispose?.({ flush: false }); } catch {}
      return Promise.resolve({ ok: true, deleted: false });
    }
    const p = typeof store?.disableAndPurgeAsync === 'function'
      ? store.disableAndPurgeAsync({ dispose: true })
      : Promise.resolve(purgeComposerDraftsFileSync());
    const tracked = p.catch(() => ({ ok: false })).finally(() => {
      if (this._composerDraftsPurgePromise === tracked) this._composerDraftsPurgePromise = null;
    });
    this._composerDraftsPurgePromise = tracked;
    return tracked;
  }

  async disposeAll() {
    this.markStopping();
    await this.shutdownComposerDrafts();
    await this._aiProfileStorePromise?.catch(() => null);
    if (this._lazyAiProfileStore) {
      const st = this._lazyAiProfileStore;
      this._lazyAiProfileStore = null;
      try {
        if (typeof st.dispose === 'function') await st.dispose();
        else if (typeof st.close === 'function') await st.close();
        else if (typeof st.stop === 'function') await st.stop();
      } catch {}
    }
    await this.stopOmniServer();
    await this._sidebarServicePromise?.catch(() => null);
    if (this.sidebarService) {
      const sb = this.sidebarService;
      this.sidebarService = null;
      try {
        if (typeof sb.dispose === 'function') await sb.dispose();
      } catch {}
    }
    await this._wallpaperServicePromise?.catch(() => null);
    if (this._lazyWallpaperService) {
      const wp = this._lazyWallpaperService;
      this._lazyWallpaperService = null;
      try {
        if (typeof wp.dispose === 'function') await wp.dispose();
      } catch {}
    }
    await this._suggesterServicePromise?.catch(() => null);
    if (this._lazySuggesterService) {
      const sg = this._lazySuggesterService;
      this._lazySuggesterService = null;
      try {
        if (typeof sg.dispose === 'function') await sg.dispose();
      } catch {}
    }
  }
}
