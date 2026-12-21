// AGY Prism Studio Dock -- Appearance Tab
(function(G){'use strict';if(!G)return;
const F=Object.freeze,LG=F({palette:{claude:'warm'},performanceMode:{auto:'balanced',eco:'performance'}});
const SCENE_PRESETS=F({
  ultra:F({motionLevel:'ultra',targetFps:'180',homeRipple:!0,homeGlow:!0,sidebarCompact:!1,smoothCaret:!0,ambientIntensity:'100'}),
  focus:F({motionLevel:'subtle',targetFps:'120',homeRipple:!1,homeGlow:!1,convRipple:'off',mascot:'off',sidebarCompact:!0,smoothCaret:!0,ambientIntensity:'35'}),
  eco:F({motionLevel:'off',targetFps:'60',homeRipple:!1,homeGlow:!1,convRipple:'off',mascot:'off',sidebarCompact:!1,smoothCaret:!1,ambientIntensity:'0'}),
});
const gR=(x,ck,gk)=>x?.[ck]||G[gk]||(typeof window!=='undefined'?window[gk]:null)||null;
const gK=(x)=>gR(x,'uiKit','__agPrismDockUiKit'),gB=(x)=>gR(x,'bridges','__agPrismDockBridges'),gS=(x)=>gR(x,'store','__agPrismDockStore'),gSp=(x)=>gR(x,'specimen','__agPrismDockSpecimen');
const gW=(x)=>x?.win||(typeof window!=='undefined'?window:G),dEl=(x)=>(x?.doc||(typeof document!=='undefined'?document:null))?.documentElement;
const DF=F({palette:'obsidian',lightPreset:'crystal',darkAura:'subtle',darkAuraStyle:'prism',accentTone:'follow',ambientIntensity:'100',cornerStyle:'balanced',logoInk:'accent',homeLayout:'studio',homeGlow:!0,homeRipple:!0,convRipple:'off',motionLevel:'ultra',performanceMode:'balanced',targetFps:'180',codeLigatures:!1,ignoreReducedMotion:!1,...(G.__agPrismDockStore?.DEFAULT_CONFIG||null)});
const dF=(x)=>{const s=gS(x)?.DEFAULT_CONFIG;return s?{...DF,...s}:DF;};
const tx=(x,k,fb)=>gB(x)?.tx?gB(x).tx(x,k,fb):/* CH20_ELIDE_START */(typeof x?.t==='function'?x.t(k,fb):fb||k)/* CH20_ELIDE_END */;
const gC=(x)=>gB(x)?.gCfg?gB(x).gCfg(x):/* CH20_ELIDE_START */(x?.state?.config&&typeof x.state.config==='object'?x.state.config:(x?.state||{}))/* CH20_ELIDE_END */;
const vO=(c,k,df=DF)=>{const r=c[k];if(r==null)return df[k];if(typeof df[k]==='boolean')return typeof r==='boolean'?r:r==='on'||r==='true'||r==='1';const s=String(r),m=LG[k];return m&&Object.prototype.hasOwnProperty.call(m,s)?m[s]:s;};
const ACCENT_DOTS=F({follow:'linear-gradient(135deg,#60a5fa,#a78bfa,#38bdf8)',cobalt:'#60a5fa',iris:'#a78bfa',amber:'#f2b84b',mono:'#94a3b8'});
const isW=(x)=>{const st=x?.state||{},sw=gS(x)?.getState?.()?.wallpaper;if(st.wallpaper?.config?.enabled||st.wallpaper?.enabled||sw?.config?.enabled||sw?.enabled)return true;try{return dEl(x)?.getAttribute?.('data-ag-prism-wallpaper')==='on';}catch{return false;}};
const rTh=(x)=>{const s=x?.state||{},cd=s.resolvedTheme||s.effectiveTheme||s.hostTheme||s.theme;if(cd==='light'||cd==='dark')return cd;try{const a=dEl(x)?.getAttribute?.('data-ag-cs-theme');if(a==='light'||a==='dark')return a;}catch{}return'dark';};
const gEN=(x)=>{const e=gW(x)?.electronNative;return e&&typeof e.getZoomLevel==='function'&&typeof e.zoomIn==='function'&&typeof e.zoomOut==='function'&&typeof e.resetZoom==='function'?e:null;};
const pt=(x,o)=>typeof x?.patchConfig==='function'?Promise.resolve(x.patchConfig(o)).catch((e)=>{x.showHumanError?x.showHumanError(e||{code:'config_write_failed'}):/* CH20_ELIDE_START */x.toast?.(tx(x,'statusOffline'),'err')/* CH20_ELIDE_END */;return null;}):Promise.resolve(null);

function render(ct,x){
  const K=gK(x);if(!ct||!x||!K)return;K.clr(ct);
  const M=K.mk,cfg=gC(x),df=dF(x),t=(k)=>tx(x,k),o=(k)=>t('ao.'+k),wp=isW(x),rT=rTh(x);
  const pf=vO(cfg,'performanceMode',df)==='performance',mo=vO(cfg,'motionLevel',df)==='off',ho=vO(cfg,'homeLayout',df)==='off',at=(k)=>({'data-testid':`prism-dock-ctrl-${k}`});
  const sR=(k,lk,sp,dk,oh,sc)=>K.segmentRow(x,{key:k,title:t(lk),desc:dk?t(dk):'',overrideHint:oh||'',value:vO(cfg,k,df),defaultValue:df[k],...(sc?{segClass:sc}:null),attrs:at(k),options:sp.split(' ').map((p)=>{const[v,a]=p.split(':');return[v,a?a[0]==='@'?a.slice(1):o(a):o(v)];}),onChange:(v)=>void pt(x,{[k]:v})});
  const wR=(k,lk,oh)=>K.toggleRow(x,{key:k,title:t(lk),checked:!!vO(cfg,k,df),defaultValue:df[k],overrideHint:oh||'',attrs:at(k),onChange:(v)=>void pt(x,{[k]:v})});
  const mOv=(h)=>h&&ho?t('ovHomeOff'):(mo?t('ovMotion'):(pf?t('ovPerf'):''));

  // Linear host zoom readout (PR #389/#390: electronNative.getZoomLevel() returns linear scale factor 1.0 = 100%)
  const en=gEN(x);let zR=null;
  if(en){
    const fZ=(v)=>{const n=+v;return`${Number.isFinite(n)&&n>0?Math.round(n*100):100}%`;},zB=(cl,s,al,id)=>M(x,'button',{type:'button',class:cl,text:s,...(al?{'aria-label':al}:null),'data-testid':id});
    const zO=zB('dock-zoom-btn','\u2212','Zoom Out','prism-host-zoom-out'),zV=zB('dock-zoom-btn dock-zoom-val','100%',0,'prism-host-zoom-reset'),zI=zB('dock-zoom-btn','+','Zoom In','prism-host-zoom-in');
    zV.title=t('btnResetDefault');
    const w=gW(x),zT=new Set(),clT=()=>{for(const id of zT)clearTimeout(id);zT.clear();};let zDead=0;
    const setZ=(v)=>{if(zDead)return;const s=fZ(v);if(zV.textContent!==s)zV.textContent=s;};
    const rd=()=>{if(zDead)return;try{const v=en.getZoomLevel();v?.then?void v.then(setZ,()=>{}):setZ(v);}catch{}};
    const sc=()=>{clT();for(const ms of[60,200]){const id=setTimeout(()=>{zT.delete(id);rd();},ms);zT.add(id);}};
    const ac=(fn)=>{try{const r=fn();if(r?.then)void r.then(()=>{rd();sc();},()=>{rd();sc();});else{rd();sc();}}catch{}};
    const onRz=()=>rd();
    w?.addEventListener?.('resize',onRz);
    x.onTabCleanup?.(()=>{zDead=1;clT();w?.removeEventListener?.('resize',onRz);});
    zO.addEventListener('click',()=>ac(()=>en.zoomOut()));zV.addEventListener('click',()=>ac(()=>en.resetZoom()));zI.addEventListener('click',()=>ac(()=>en.zoomIn()));rd();
    zR=M(x,'div',{class:'ctrl-row','data-prism-control':'hostZoom','data-testid':'prism-dock-ctrl-hostZoom'},[M(x,'div',{class:'ctrl-label-wrap'},[M(x,'div',{class:'ctrl-label-line'},[M(x,'span',{class:'ctrl-label',text:t('appZoom')})])]),M(x,'div',{class:'ctrl-action'},[M(x,'div',{class:'dock-zoom-bar',role:'group','aria-label':t('appZoom')},[zO,zV,zI])])]);
  }

  const sp=gSp(x);
  const mkDrawer=(num,foldId,secId,title,sumTxt,ch,testId)=>{
    const ks=ch.filter(Boolean);if(!ks.length)return null;
    if(sp?.renderDrawer)return sp.renderDrawer(x,{num,foldId,sectionId:secId,title,summary:sumTxt,children:ks,testId});
    return(/* CH20_ELIDE_START */(()=>{
      const atD={'data-dock-fold':foldId,'data-dock-section':secId,...(testId?{'data-testid':testId}:null)};
      return M(x,'details',{class:'prism-fold swiss-drawer',attrs:atD},[
        M(x,'summary',{class:'prism-fold-summary'},[
          M(x,'span',{class:'swiss-drawer-title'},[M(x,'span',{class:'swiss-idx-num',text:num}),M(x,'span',{text:`/ ${title}`})]),
          M(x,'span',{class:'swiss-drawer-right'},[sumTxt?M(x,'span',{class:'swiss-drawer-sum',text:sumTxt}):null,M(x,'span',{class:'prism-fold-chevron',text:'\u25be','aria-hidden':'true'})].filter(Boolean)),
        ]),
        M(x,'div',{class:'prism-fold-body'},ks),
      ]);
    })()/* CH20_ELIDE_END */)||null;
  };

  const wH=wp&&rT==='dark'?t('ovWp'):'';
  const palCtrl=sR('palette','appPalette','host obsidian:obs warm','',wH);
  // External theme coexistence hint (#373) when palette !== 'host'
  const palHint=vO(cfg,'palette',df)!=='host'?M(x,'div',{class:'dock-notice-soft',text:t('appPaletteHostHint'),'data-testid':'prism-palette-host-hint'}):null;
  const acRow=sR('accentTone','appAccentTone','follow cobalt iris amber mono','','','seg-group is-row-5');
  for(const btn of Array.from(acRow?.querySelectorAll?.('.seg-btn')||[])){
    const dv=btn.getAttribute?.('data-value'),col=ACCENT_DOTS[dv];
    if(col&&btn.insertBefore){const dot=M(x,'span',{class:'accent-dot',style:{background:col},'aria-hidden':'true'});if(dot)btn.insertBefore(dot,btn.firstChild);}
  }

  const heroSpec=sp?.renderAppearanceSpecimen?sp.renderAppearanceSpecimen(x,{resolvedTheme:rT,palette:vO(cfg,'palette',df),lightPreset:vO(cfg,'lightPreset',df),glowStyle:vO(cfg,'darkAuraStyle',df),glowStrength:vO(cfg,'darkAura',df),accentTone:vO(cfg,'accentTone',df),ambientIntensity:vO(cfg,'ambientIntensity',df),cornerStyle:vO(cfg,'cornerStyle',df)}):null;
  const g1=K.section(x,{id:'appearance-theme',className:'dock-group is-spacious',title:`01 / ${t('swSecCoreApp')||t('appGrpTheme')}`,children:[palCtrl,palHint,acRow,zR].filter(Boolean)});

  const cs=[];
  if(rT==='dark'){
    cs.push(sR('darkAuraStyle','appDarkAuraStyle','prism neon','',wH),sR('darkAura','appDarkAura','subtle balanced:bal vivid','',wH));
  }else{
    cs.push(sR('lightPreset','appLightPreset','crystal:crys alabaster:alab'));
  }
  cs.push(sR('ambientIntensity','appAmbient','0:@0% 35:@35% 70:@70% 100:@100%','','','seg-group is-row-4'));
  cs.push(sR('cornerStyle','appCornerStyle','sharp balanced:bal soft'));
  cs.push(sR('logoInk','appLogoInk','accent foreground:fg'));
  const curAmb=vO(cfg,'ambientIntensity',df),curGlow=vO(cfg,'darkAura',df),curGlowKey=curGlow==='balanced'?'bal':curGlow;
  const optSum=rT==='dark'?`${o(vO(cfg,'darkAuraStyle',df))} \u00b7 ${o(curGlowKey)} \u00b7 ${curAmb}%`:`${o(vO(cfg,'lightPreset',df)==='crystal'?'crys':'alab')} \u00b7 ${curAmb}%`;
  const g2=mkDrawer('02','appearance-optics','appearance-atmosphere',t('swSecOpticsFine')||t('appGrpAtmosphere'),optSum,cs);

  const matchPreset=(spec)=>Object.entries(spec).every(([k,v])=>vO(cfg,k,df)===v);
  const actPreset=Object.keys(SCENE_PRESETS).find((id)=>matchPreset(SCENE_PRESETS[id]))||'';
  const presetRow=M(x,'div',{class:'ctrl-row is-stacked','data-prism-control':'scenePreset','data-field-id':'scenePreset','data-testid':'prism-dock-ctrl-scenePreset'},[
    M(x,'div',{class:'ctrl-label-wrap'},[M(x,'div',{class:'ctrl-label-line'},[M(x,'span',{class:'ctrl-label',text:t('appScenePreset')})])]),
    M(x,'div',{class:'dock-btn-row',role:'group','aria-label':t('appScenePreset')},[['ultra','appPresetUltra'],['focus','appPresetFocus'],['eco','appPresetEco']].map(([pid,lk])=>M(x,'button',{type:'button',class:'dock-btn dock-btn-sm'+(actPreset===pid?' dock-btn-primary is-active':''),text:t(lk),'aria-pressed':actPreset===pid?'true':'false','data-dock-action':'scene-preset','data-scene-preset':pid,'data-testid':`prism-dock-preset-${pid}`,on:{click:()=>void pt(x,{...SCENE_PRESETS[pid]})}}))),
  ]);
  const curPerf=vO(cfg,'performanceMode',df),curFps=vO(cfg,'targetFps',df);
  const advSum=`${o(curPerf==='balanced'?'bal':(curPerf==='performance'?'perf':'qual'))} \u00b7 ${curFps==='native'?o('native'):curFps+'Hz'}`;
  const adv=mkDrawer('03','appearance-advanced','appearance-advanced',t('appGrpMotion'),advSum,[
    presetRow,
    sR('homeLayout','appHomeLayout','studio classic off'),
    wR('homeGlow','appHomeGlow',mOv(1)),
    wR('homeRipple','appHomeRipple',mOv(1)),
    sR('convRipple','appConvRipple','off subtle medium:med full','',mOv(0),'seg-group is-row-4'),
    sR('motionLevel','appMotionLevel','off subtle standard:std ultra','','','seg-group is-row-4'),
    sR('performanceMode','appPerfMode','balanced:bal performance:perf quality:qual'),
    sR('targetFps','appTargetFps','60:@60 120:@120 180:@180 native','',pf&&curFps!=='60'?t('ovPerfFps'):'','seg-group is-row-4'),
    wR('codeLigatures','appCodeLigatures'),
    wR('ignoreReducedMotion','appIgnoreReducedMotion',mo?t('ovMotion'):''),
  ],'prism-dock-appearance-advanced');

  for(const n of[heroSpec,g1,g2,adv])if(n)ct.appendChild(n);
}

const SIDS=['appearance-theme','appearance-atmosphere','appearance-motion','appearance-advanced'];
const SRCH='hostZoom|0|appZoom|zoom scale;palette|0|appPalette|obsidian warm host;accentTone|0|appAccentTone|cobalt iris amber mono;darkAuraStyle|1|appDarkAuraStyle|glow prism neon;darkAura|1|appDarkAura|glow;lightPreset|1|appLightPreset|crystal alabaster;ambientIntensity|1|appAmbient|glow;cornerStyle|1|appCornerStyle|radius;logoInk|1|appLogoInk|accent;scenePreset|2|appScenePreset|scene preset ultra focus eco performance;homeLayout|2|appHomeLayout|studio classic;homeGlow|2|appHomeGlow|glow;homeRipple|2|appHomeRipple|ripple;convRipple|2|appConvRipple|ripple;motionLevel|2|appMotionLevel|animation;performanceMode|2|appPerfMode|balanced quality;targetFps|2|appTargetFps|fps 60 120 180;codeLigatures|3|appCodeLigatures|font ligatures;ignoreReducedMotion|3|appIgnoreReducedMotion|motion'.split(';');
function getSearchItems(x){
  const secs=['appGrpTheme','appGrpAtmosphere','appGrpMotion','appAdvTitle'].map((k)=>tx(x,k)),lt=rTh(x)==='light';
  const hd={hostZoom:!gEN(x),lightPreset:!lt,darkAuraStyle:lt,darkAura:lt};
  return SRCH.map((r)=>r.split('|')).filter(([k])=>!hd[k]).map(([k,i,tk,kw])=>{const l=tx(x,tk);return{id:`appearance:${k}`,key:k,fieldId:k,tab:'appearance',sectionId:SIDS[+i],section:SIDS[+i],sectionLabel:secs[+i],title:l,label:l,keywords:kw.split(' ')};});
}
const mod={render,getSearchItems};G.__agPrismDockModules=G.__agPrismDockModules||{};G.__agPrismDockModules.appearance=mod;
if(typeof module==='object'&&module&&module.exports)module.exports=mod;
})(typeof globalThis!=='undefined'?globalThis:typeof window!=='undefined'?window:this);
