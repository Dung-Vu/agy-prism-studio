// AGY Prism Studio Dock -- Unified State Bus
(function(R,F){'use strict';const a=F(R);if(R)R.__agPrismDockStore=a;if(typeof globalThis!=='undefined'&&globalThis&&globalThis!==R)globalThis.__agPrismDockStore=a;if(typeof window!=='undefined'&&window&&window!==R)window.__agPrismDockStore=a;if(typeof module==='object'&&module&&module.exports)module.exports=a;})(typeof globalThis!=='undefined'?globalThis:(typeof window!=='undefined'?window:this),function(G){'use strict';
const O=(v)=>!!(v&&typeof v==='object'&&!Array.isArray(v)),Fn=(v)=>typeof v==='function',isT=(v)=>v==='dark'||v==='light',F=Object.freeze,own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const fl=(v,ks)=>Object.fromEntries(ks.split(' ').map((k)=>[k,v]));
const DEF=(()=>{
  const o={
    ...fl('auto','telemetryModule effortSliderModule'),
    ...fl('off','convRipple sidebarNavFold projectPartitions sidebarStudio contextGuard composerDrafts wallpaperModule suggesterModule'),
    ...fl(true,'homeRipple homeGlow composerRestyle sidebarRestyle smoothCaret contextMenu'),
    ...fl(false,'ignoreReducedMotion telemetryPassiveQuotaOnly telemetrySpeedCard sidebarCompact codeLigatures autoArchiveOnExit prismDockPinned'),
    ...fl('','telemetryMetrics telemetryCardOrder hiddenDockTabs'),
    ...fl('studio','homeLayout placeholderStyle'),
    ...fl('balanced','performanceMode cornerStyle'),
    ...fl('on','effortMemory omniModule hostPerf inlineDiffModule'),
    language:'vi',
    palette:'obsidian',
    lightPreset:'crystal',
    darkAura:'subtle',
    darkAuraStyle:'prism',
    motionLevel:'ultra',
    targetFps:'180',
    telemetryQuotaMode:'compact',
    periodicModelPicker:'standard',
    mascot:'crab',
    logoInk:'accent',
    scrollBottomMotion:'smooth',
    accentTone:'follow',
    ambientIntensity:'100',
    linkTarget:'builtin',
    compactThreshold:'80',
    effortMemoryMap:F({}),
    pollIntervalMs:2500,
  };
  for(const[k,v]of Object.entries({lang:'vi',homeMode:'studio',ripple:'on',composer:'on',promptStyle:'studio',sidebar:'on'}))Object.defineProperty(o,k,{value:v,enumerable:false});
  return F(o);
})();
const WDF=F({enabled:false,mediaPath:'',mediaType:'',opacity:0.28,blurPx:4,dimOverlay:0.45,convOverlay:null,fit:'cover',pauseOnBlur:true});
const SB=new Set('ignoreReducedMotion telemetryPassiveQuotaOnly telemetrySpeedCard sidebarCompact codeLigatures autoArchiveOnExit prismDockPinned'.split(' '));
const OB=new Set('telemetryModule effortSliderModule effortMemory sidebarNavFold projectPartitions omniModule sidebarStudio contextGuard composerDrafts hostPerf inlineDiffModule wallpaperModule suggesterModule'.split(' '));
const LEG=F({palette:F({claude:'warm'}),performanceMode:F({auto:'balanced',eco:'performance'}),mascot:F({dual:'crab','r:c1,k1':'crab','r:c1,k1+m':'minis','r:c1,k1,d1,w1':'quad','r:c1,k1,d1,w1+m':'quad-minis'}),periodicModelPicker:F({true:'standard',on:'standard','2d':'standard',lowpower:'standard','3d':'keyboard3d',false:'off'}),convRipple:F({true:'medium',on:'medium',false:'off'})});
const nV=(k,r)=>{
  if(r===void 0||r===null)return r;
  if((k==='telemetryMetrics'||k==='telemetryCardOrder')&&Array.isArray(r))return r.join(',');
  const d=DEF[k];
  if(typeof d==='boolean')return typeof r==='boolean'?r:(r==='on'||r==='true'||r==='1'?true:r==='off'||r==='false'||r==='0'?false:(SB.has(k)?false:!!r));
  if(OB.has(k)&&(typeof r==='boolean'||r==='true'||r==='false'))return r===true||r==='true'?'on':'off';
  const sl=typeof r==='string'?r.trim().toLowerCase():String(r);
  if(k==='language'&&typeof r==='string'){if(sl==='auto')return'auto';if(sl==='vi'||sl.startsWith('vi-')||sl==='vietnamese')return'vi';return'en';}
  const m=LEG[k],s=k==='periodicModelPicker'||k==='convRipple'?sl:String(r);
  if(m&&own(m,s))return m[s];
  if(k==='convRipple'&&(sl==='subtle'||sl==='medium'||sl==='full'))return sl;
  if(k==='periodicModelPicker'&&sl==='standard')return sl;
  return typeof d==='number'?((typeof r==='number'||(typeof r==='string'&&r.trim()!==''))&&Number.isFinite(+r)?+r:r):r;
};
const cW=(w)=>{
  const src=O(w?.config)?w.config:(O(w)?w:{});
  const cf={...WDF};
  for(const k of Object.keys(WDF))if(src[k]!==void 0)cf[k]=src[k];
  const mu=typeof w?.mediaUrl==='string'?w.mediaUrl:(typeof src.mediaUrl==='string'?src.mediaUrl:'');
  const o={config:cf,mediaUrl:mu,mediaPath:typeof cf.mediaPath==='string'?cf.mediaPath:'',mediaType:typeof cf.mediaType==='string'?cf.mediaType:''};
  if(w?.serverRunning!==void 0)o.serverRunning=!!w.serverRunning;
  else if(src.serverRunning!==void 0)o.serverRunning=!!src.serverRunning;
  return o;
};
/* CH20_ELIDE_START */const bV=(v)=>v===true||v==='true'||v==='on'?true:(v===false||v==='false'||v==='off'?false:null),nNum=(v)=>typeof v==='number'?(Number.isFinite(v)?v:NaN):(typeof v==='string'&&v.trim()!==''?Number(v):NaN),eqO=(a,b,d=0)=>{if(a===b)return true;if(d>4||!O(a)||!O(b))return false;const ka=Object.keys(a),kb=Object.keys(b);if(ka.length!==kb.length)return false;for(const k of ka)if(!own(b,k)||!eqO(a[k],b[k],d+1))return false;return true;},eqFb=(a,b)=>{if(a==null||b==null)return a===b;if((typeof a==='number'&&!Number.isFinite(a))||(typeof b==='number'&&!Number.isFinite(b)))return false;if(a===b)return true;if(O(a)&&O(b))return eqO(a,b);const ba=bV(a),bb=bV(b);if(typeof a==='boolean'||typeof b==='boolean'||(ba!==null&&bb!==null))return ba!==null&&ba===bb;if(typeof a==='number'||typeof b==='number'){const na=nNum(a),nb=nNum(b);return Number.isFinite(na)&&Number.isFinite(nb)&&Math.abs(na-nb)<=1e-6;}return false;};/* CH20_ELIDE_END */;
const eq=(a,b)=>{const f=G?.__agPrismDockBridges?.eqVal||(typeof window!=='undefined'?window.__agPrismDockBridges?.eqVal:null);return Fn(f)?f(a,b):(typeof eqFb==='function'?eqFb(a,b):a===b);};
function mkStore(init={}){
  const o=O(init)?init:{},ls=new Set(),c0={...DEF,lang:'vi',homeMode:'studio',ripple:'on',composer:'on',promptStyle:'studio',sidebar:'on',...(O(o.config)?o.config:null)};
  const w0=O(o.wallpaper)?cW(o.wallpaper):cW({});
  const st={config:c0,resolvedTheme:isT(o.resolvedTheme)?o.resolvedTheme:'dark',lang:typeof o.lang==='string'&&o.lang?o.lang:(c0.language||'vi'),wallpaper:w0};
  const gS=()=>({config:{...st.config},resolvedTheme:st.resolvedTheme,lang:st.lang,wallpaper:cW(st.wallpaper)});
  const nt=(m)=>{if(!ls.size)return;const sn=gS();for(const f of[...ls])try{f(sn,m||{});}catch{}};
  const sub=(f)=>Fn(f)?(ls.add(f),()=>{ls.delete(f);}):()=>{};
  const aW=(ws,si)=>{
    if(!O(ws))return gS().wallpaper;
    const prev=st.wallpaper.config||{};
    const src=O(ws.config)?ws.config:(O(ws.cfg)?ws.cfg:ws);
    const merged={...WDF,...prev};
    for(const k of Object.keys(WDF))if(src[k]!==void 0)merged[k]=src[k];
    const hasMu=typeof ws.mediaUrl==='string'||typeof src.mediaUrl==='string';
    const nextMu=typeof ws.mediaUrl==='string'?ws.mediaUrl:(typeof src.mediaUrl==='string'?src.mediaUrl:(typeof st.wallpaper.mediaUrl==='string'?st.wallpaper.mediaUrl:''));
    const mu=hasMu?nextMu:(merged.enabled&&merged.mediaPath?nextMu:'');
    const nw={config:merged,mediaUrl:mu,mediaPath:typeof merged.mediaPath==='string'?merged.mediaPath:'',mediaType:typeof merged.mediaType==='string'?merged.mediaType:''};
    if(ws.serverRunning!==void 0)nw.serverRunning=!!ws.serverRunning;
    else if(src.serverRunning!==void 0)nw.serverRunning=!!src.serverRunning;
    else if(st.wallpaper.serverRunning!==void 0)nw.serverRunning=st.wallpaper.serverRunning;
    st.wallpaper=nw;if(!si)nt({type:'wallpaper'});return gS().wallpaper;
  };
  const sW=(ws)=>aW(ws,0);
  const sy=(sn)=>{
    if(!O(sn))return gS();if(O(sn.config))st.config={...st.config,...sn.config};
    const cd=sn.resolvedTheme||sn.effectiveTheme||sn.theme;if(isT(cd))st.resolvedTheme=cd;
    if(typeof sn.lang==='string'&&sn.lang.trim())st.lang=sn.lang.trim();else if(typeof st.config.language==='string'&&st.config.language.trim())st.lang=st.config.language.trim();
    const ws=O(sn.wallpaper)?sn.wallpaper:(O(sn.wallpaperState)?sn.wallpaperState:null);if(ws)aW(ws,1);nt({type:'sync'});return gS();
  };
  const gD=(k)=>{if(typeof k!=='string'||!k)return;if(k.startsWith('wp.')){const s=k.slice(3);return own(WDF,s)?WDF[s]:void 0;}return own(DEF,k)?DEF[k]:void 0;};
  const iM=(k)=>{if(typeof k!=='string'||!k)return false;const d=gD(k);if(d===void 0)return false;if(k.startsWith('wp.')){const v=st.wallpaper.config?.[k.slice(3)];return v!=null&&!eq(v,d);}const r=st.config[k];return r!=null&&!eq(nV(k,r),d);};
  const sK=(k,v,x)=>{
    if(typeof k!=='string'||!k)return Promise.resolve(null);
    if(k.startsWith('wp.')){
      const s=k.slice(3),p={[s]:v};
      aW({config:p},0);return Fn(x?.callWallpaper)?Promise.resolve(x.callWallpaper('save-config',p)):Promise.resolve({ok:true});
    }
    st.config[k]=v;if((k==='language'||k==='lang')&&typeof v==='string')st.lang=v;
    nt({type:'config',key:k,value:v});
    if(Fn(x?.patchConfig))return Promise.resolve(x.patchConfig({[k]:v}));
    if(Fn(x?.setSetting))return Promise.resolve(x.setSetting(k,v));
    const w=x?.win||(typeof window!=='undefined'?window:G);if(Fn(w?.__agPrismSetting))try{w.__agPrismSetting(JSON.stringify({key:k,value:v}));}catch{}
    return Promise.resolve({ok:true});
  };
  return{getState:gS,subscribe:sub,syncFromShell:sy,setConfigKey:sK,setWallpaperState:sW,getDefaultValue:gD,isModified:iM};
}
const sg=mkStore();
return F({DEFAULT_CONFIG:DEF,WALLPAPER_DEFAULTS:WDF,createDockStore:mkStore,normCfgVal:nV,eqVal:eq,...sg});
});
