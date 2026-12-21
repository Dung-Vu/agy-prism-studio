// AGY Prism Studio Dock tab: 'wallpaper' (Local Image & Video Wallpaper Studio — zero DLC/Steam/Scene engine)
(function(r,f){'use strict';const m=f();r.__agPrismDockModules=r.__agPrismDockModules||{};r.__agPrismDockModules.wallpaper=m;if(typeof window!=='undefined'&&window&&window!==r){window.__agPrismDockModules=window.__agPrismDockModules||{};window.__agPrismDockModules.wallpaper=m;}if(typeof module==='object'&&module.exports)module.exports=m;})(typeof globalThis!=='undefined'?globalThis:(typeof window!=='undefined'?window:this),function(){'use strict';
const Fn=(v)=>typeof v==='function',S=String,B=Boolean;
const WDF=Object.freeze({enabled:false,mediaPath:'',mediaType:'',opacity:0.28,blurPx:4,dimOverlay:0.45,convOverlay:null,fit:'cover',pauseOnBlur:true});
const gR=(c,k,pk)=>c?.[pk]||(typeof globalThis!=='undefined'?globalThis[k]:null)||(typeof window!=='undefined'?window[k]:null)||null;
const gK=(c)=>gR(c,'__agPrismDockUiKit','uiKit'),gB=(c)=>gR(c,'__agPrismDockBridges','bridges'),gS=(c)=>gR(c,'__agPrismDockStore','store'),gSp=(c)=>gR(c,'__agPrismDockSpecimen','specimen');
const tr=(c,k,v)=>gB(c)?.tx?gB(c).tx(c,k,v):/* CH20_ELIDE_START */(Fn(c?.t)?c.t(k,v):k)/* CH20_ELIDE_END */;
const sErr=(c,e)=>Fn(c?.showHumanError)?c.showHumanError(e):gB(c)?.showHumanError?.(e,{ctx:c});
const callW=(c,a,p={})=>Fn(c?.callWallpaper)?Promise.resolve(c.callWallpaper(a,p)):(gB(c)?.callWallpaper?Promise.resolve(gB(c).callWallpaper(a,p,c?.win)):Promise.resolve({ok:false,offline:true}));
const basename=(p)=>{const s=S(p||'').trim();if(!s)return'';const parts=s.split(/[\\/]/).filter(Boolean);return parts[parts.length-1]||s;};
const getWpClient=(c)=>c?.win?.__agPrismWallpaper||(typeof window!=='undefined'?window.__agPrismWallpaper:null)||(typeof globalThis!=='undefined'?globalThis.__agPrismWallpaper:null)||null;
const readWp=(c)=>{
  const st=gS(c)?.getState?.()?.wallpaper||c?.state?.wallpaper||{};
  const src=st.config&&typeof st.config==='object'?st.config:st;
  const cfg={...WDF,...src};
  const mu=typeof st.mediaUrl==='string'&&st.mediaUrl?st.mediaUrl:(typeof src.mediaUrl==='string'?src.mediaUrl:'');
  return{cfg,mediaUrl:S(mu)};
};

function renderWallpaper(ct,c){
  const kit=gK(c);if(!ct||!kit)return;kit.clr(ct);
  const M=(tg,o,ch)=>kit.mk(c,tg,o,ch),sp=gSp(c);
  const seq=(Number(ct.__agWpSeq)||0)+1;ct.__agWpSeq=seq;
  const stale=()=>ct.__agWpSeq!==seq;

  let cur=readWp(c),busy=false;
  const rt=M('div',{class:'prism-tab-body','data-prism-tab':'wallpaper'});

  // Master enable switch embedded in Swiss Viewfinder HUD
  const mSw=M('button',{type:'button',class:'prism-switch'+(cur.cfg.enabled?' is-on':''),attrs:{role:'switch','aria-checked':cur.cfg.enabled?'true':'false','aria-label':tr(c,'wpMasterEnable'),'data-testid':'prism-wp-master-switch'},on:{click:(e)=>{e?.stopPropagation?.();if(busy)return;const nx=!cur.cfg.enabled;void savePatch({enabled:nx},nx?{ensureModuleOn:true}:null);}}});
  const vf=sp?.renderWallpaperViewfinder?sp.renderWallpaperViewfinder(c,{enabled:cur.cfg.enabled,masterToggle:mSw}):/* CH20_ELIDE_START */M('div',{class:'wp-current-strip swiss-viewfinder','data-testid':'prism-wp-current-strip'},[M('div',{class:'wp-thumb-mini'}),M('div',{class:'wp-strip-meta swiss-vf-hud'},[M('span',{class:'wp-strip-name'}),mSw])])/* CH20_ELIDE_END */;
  const thumbEl=vf?.querySelector?.('.wp-thumb-mini'),nameEl=vf?.querySelector?.('.wp-strip-name'),dotEl=vf?.querySelector?.('[data-role="vf-signal-dot"]');

  const statusMeta=M('span',{class:'micro-badge',text:''});
  const pathInput=M('input',{class:'prism-input',type:'text',placeholder:tr(c,'wpPathPlaceholder'),value:cur.cfg.mediaPath||'','data-testid':'prism-wp-path-input'});
  const applyPathBtn=M('button',{type:'button',class:'btn-subtle',text:tr(c,'wpApplyPath'),'data-testid':'prism-wp-path-apply',on:{click:()=>{const p=S(pathInput.value||'').trim();if(!p)return;void savePatch({mediaPath:p,enabled:true},{ensureModuleOn:true});}}});
  const pickBtn=M('button',{type:'button',class:'btn-primary wp-pick-primary',text:tr(c,'wpPickFile'),'data-testid':'prism-wp-pick-file',on:{click:()=>void doPick()}});
  const clearBtn=M('button',{type:'button',class:'btn-subtle',text:tr(c,'wpClearMedia'),'data-testid':'prism-wp-clear-media',on:{click:()=>void doClear()}});

  const syncHeader=()=>{
    const cfg=cur.cfg,en=B(cfg.enabled);
    mSw.setAttribute('aria-checked',en?'true':'false');
    mSw.classList?.toggle?.('is-on',en);
    if(dotEl)dotEl.className='swiss-signal-dot'+(en?'':' is-off');
    const nm=basename(cfg.mediaPath);
    if(nameEl)nameEl.textContent=nm||tr(c,'wpNoMedia');
    const kind=cfg.mediaType==='video'?tr(c,'wpTypeVideo'):(cfg.mediaType==='image'?tr(c,'wpTypeImage'):tr(c,'ao.off'));
    statusMeta.textContent=nm?`${kind} \u00b7 ${en?tr(c,'dock.common.on'):tr(c,'ao.off')}`:tr(c,'wpNoMedia');
    clearBtn.disabled=busy||!cfg.mediaPath;
    if(pathInput.value!==S(cfg.mediaPath||''))pathInput.value=S(cfg.mediaPath||'');
    if(thumbEl){
      const nextUrl=en?S(cur.mediaUrl||''):'',nextType=cfg.mediaType==='video'?'video':'image';
      if(thumbEl.__agWpThumbUrl!==nextUrl||thumbEl.__agWpThumbType!==nextType){
        kit.clr(thumbEl);
        thumbEl.__agWpThumbUrl=nextUrl;
        thumbEl.__agWpThumbType=nextType;
        if(nextUrl&&nextType==='video'){
          const vid=M('video',{attrs:{muted:'',loop:'',playsinline:'',src:nextUrl}});
          thumbEl.appendChild(vid);
        }else if(nextUrl){
          const img=M('img',{attrs:{alt:nm||'wallpaper',src:nextUrl}});
          thumbEl.appendChild(img);
        }
      }
    }
  };

  const syncControls=()=>{
    const cfg=cur.cfg;
    const setSl=(row,val,fmt)=>{
      const re=row?.querySelector?.('.prism-range'),ve=row?.querySelector?.('.prism-slider-val');
      if(re&&String(re.value)!==String(val))re.value=String(val);
      if(ve)ve.textContent=fmt(val);
      row?.__agSyncDial?.();
    };
    const dConv=c?.state?.resolvedTheme==='light'?0.66:0.52;
    setSl(opRow,Number(cfg.opacity??WDF.opacity),(v)=>`${Math.round(v*100)}%`);
    setSl(blRow,Number(cfg.blurPx??WDF.blurPx),(v)=>`${Math.round(v)}px`);
    setSl(dimRow,Number(cfg.dimOverlay??WDF.dimOverlay),(v)=>`${Math.round(v*100)}%`);
    setSl(convRow,cfg.convOverlay==null?dConv:Number(cfg.convOverlay),(v)=>`${Math.round(v*100)}%`);
    const fitV=cfg.fit==='contain'?'contain':'cover';
    fitRow?.querySelectorAll?.('.seg-btn,[data-value]')?.forEach?.((b)=>{const on=b.getAttribute?.('data-value')===fitV;b.classList?.toggle?.('is-active',on);b.setAttribute?.('aria-pressed',on?'true':'false');});
    const pBtn=pauseRow?.querySelector?.('[role="switch"]');
    if(pBtn){const on=cfg.pauseOnBlur!==false;pBtn.classList?.toggle?.('is-on',on);pBtn.setAttribute?.('aria-checked',on?'true':'false');}
  };
  let controlsReady=false;
  const syncAll=()=>{syncHeader();if(controlsReady)syncControls();};

  const applyStore=(r)=>{
    if(!r||typeof r!=='object')return;
    const src=r.config&&typeof r.config==='object'?r.config:r;
    const hasMu=typeof r.mediaUrl==='string'||typeof src.mediaUrl==='string';
    const rawMu=typeof r.mediaUrl==='string'?r.mediaUrl:(typeof src.mediaUrl==='string'?src.mediaUrl:'');
    const st=gS(c);
    if(st?.setWallpaperState){
      const next=st.setWallpaperState(r);
      cur={cfg:{...WDF,...next.config},mediaUrl:S(hasMu?rawMu:(typeof next.mediaUrl==='string'?next.mediaUrl:cur.mediaUrl||''))};
    }else{
      cur={cfg:{...cur.cfg,...src},mediaUrl:S(hasMu?rawMu:cur.mediaUrl||'')};
    }
    try{const cl=getWpClient(c);if(cl&&Fn(cl.applyConfig)&&src&&typeof src==='object')cl.applyConfig(src);}catch{}
    syncAll();
  };

  const ensureWpModule=()=>{
    const cfg0=gB(c)?.gCfg?gB(c).gCfg(c):(c?.state?.config||{});
    if(cfg0.wallpaperModule!=='on'&&cfg0.wallpaperModule!==true)c?.patchConfig?.({wallpaperModule:'on'},{rerender:false});
  };

  const savePatch=async(patch,opts)=>{
    if(opts?.ensureModuleOn)ensureWpModule();
    busy=true;
    try{
      const r=await callW(c,'save-config',patch);
      if(stale())return;
      if(r&&r.ok!==false){applyStore(r);c?.toast?.(tr(c,'statusSaved'),'ok');}
      else sErr(c,r||{code:'config_write_failed'});
    }catch(e){if(!stale())sErr(c,e||{code:'bridge_offline'});}
    finally{busy=false;if(!stale())syncHeader();}
  };

  const doPick=async()=>{
    if(busy)return;
    ensureWpModule();
    busy=true;pickBtn.disabled=true;
    try{
      const r=await callW(c,'pick-media',{});
      if(stale())return;
      if(r&&r.ok!==false&&!r.canceled){applyStore(r);c?.toast?.(tr(c,'statusSaved'),'ok');}
      else if(r&&r.ok===false&&!r.canceled)sErr(c,r);
    }catch(e){if(!stale())sErr(c,e||{code:'bridge_offline'});}
    finally{busy=false;if(!stale()){pickBtn.disabled=false;syncHeader();}}
  };

  const doClear=async()=>{
    if(busy)return;
    busy=true;clearBtn.disabled=true;
    try{
      const r=await callW(c,'clear-media',{});
      if(stale())return;
      if(r&&r.ok!==false){cur.mediaUrl='';applyStore(r);c?.toast?.(tr(c,'statusSaved'),'ok');}
      else sErr(c,r);
    }catch(e){if(!stale())sErr(c,e||{code:'bridge_offline'});}
    finally{busy=false;if(!stale())syncHeader();}
  };

  const mkDialSlider=(key,titleKey,min,max,step,val,fmt,defVal,onCommit,onReset)=>{
    const row=kit.sliderRow(c,{key:`wp.${key}`,fieldId:`wp.${key}`,title:tr(c,titleKey),min,max,step,value:val,defaultValue:defVal,format:fmt,bindGhost:true,onInput:(n)=>{try{getWpClient(c)?.previewVisualVars?.({[key]:n});}catch{}},onCommit:(n)=>void onCommit(n),onReset:()=>void (onReset?onReset():onCommit(defVal))});
    if(sp?.enhanceDialkitSlider)sp.enhanceDialkitSlider(row,{ctx:c});
    return row;
  };

  const pathFold=M('details',{class:'wp-path-fold','data-dock-fold':'wp-manual-path'},[
    M('summary',{class:'wp-path-fold-summary'},[M('span',{text:tr(c,'wpManualPathToggle')}),M('span',{class:'wp-path-fold-chevron',text:'\u25be','aria-hidden':'true'})]),
    M('div',{class:'wp-path-fold-body'},[pathInput,applyPathBtn]),
  ]);

  const mediaCard=kit.section(c,{id:'wp-local-media',title:`01 / ${tr(c,'wpLocalImport')}`,meta:'',children:[
    M('div',{class:'dock-row'},[M('span',{class:'ctrl-desc',text:tr(c,'wpLocalDesc')}),statusMeta]),
    M('div',{class:'dock-btn-row'},[pickBtn,clearBtn]),
    pathFold,
  ]});

  const opRow=mkDialSlider('opacity','wpOpacity',0.05,0.85,0.01,Number(cur.cfg.opacity??WDF.opacity),(v)=>`${Math.round(v*100)}%`,WDF.opacity,(n)=>savePatch({opacity:n}));
  const blRow=mkDialSlider('blurPx','wpBlur',0,24,1,Number(cur.cfg.blurPx??WDF.blurPx),(v)=>`${Math.round(v)}px`,WDF.blurPx,(n)=>savePatch({blurPx:n}));
  const dimRow=mkDialSlider('dimOverlay','wpDimOverlay',0,0.85,0.01,Number(cur.cfg.dimOverlay??WDF.dimOverlay),(v)=>`${Math.round(v*100)}%`,WDF.dimOverlay,(n)=>savePatch({dimOverlay:n}));
  const defConv=c?.state?.resolvedTheme==='light'?0.66:0.52;
  const convVal=cur.cfg.convOverlay==null?defConv:Number(cur.cfg.convOverlay);
  const convRow=mkDialSlider('convOverlay','wpConvOverlay',0,0.85,0.01,convVal,(v)=>`${Math.round(v*100)}%`,defConv,(n)=>savePatch({convOverlay:n}),()=>savePatch({convOverlay:null}));
  const fitRow=kit.segmentRow(c,{key:'wp.fit',fieldId:'wp.fit',title:tr(c,'wpFit'),value:cur.cfg.fit==='contain'?'contain':'cover',defaultValue:'cover',options:[['cover',tr(c,'wpFitCover')],['contain',tr(c,'wpFitContain')]],onChange:(v)=>void savePatch({fit:v})});
  const pauseRow=kit.toggleRow(c,{key:'wp.pauseOnBlur',fieldId:'wp.pauseOnBlur',title:tr(c,'wpPauseBlur'),checked:cur.cfg.pauseOnBlur!==false,defaultValue:true,onChange:(v)=>void savePatch({pauseOnBlur:v})});
  const resetOptBtn=M('button',{type:'button',class:'btn-subtle dock-btn-sm',text:tr(c,'wpResetMediaPreset'),'data-testid':'prism-wp-reset-optics',on:{click:()=>void savePatch({opacity:WDF.opacity,blurPx:WDF.blurPx,dimOverlay:WDF.dimOverlay,convOverlay:null,fit:WDF.fit,pauseOnBlur:WDF.pauseOnBlur})}});

  const opticsCard=kit.section(c,{id:'wp-optics',title:`02 / ${tr(c,'wpSubOptics')}`,children:[opRow,blRow,dimRow,convRow,fitRow,pauseRow,M('div',{class:'dock-btn-row'},[resetOptBtn])]});

  const disBtn=M('button',{type:'button',class:'prism-btn-danger-ghost',text:tr(c,'wpDisableBtn'),'data-prism-action':'disable-wallpaper','data-testid':'prism-wp-disable-btn',on:{click:(e)=>{e?.stopPropagation?.();const fn=c?.disableModuleWithUndo?(o)=>c.disableModuleWithUndo(o):(o)=>gB(c)?.disableModuleWithUndo?.({ctx:c,...o});void fn({moduleId:'wallpaper',moduleLabel:tr(c,'tabWallpaper'),fallbackTab:c?.state?.lastCoreTab||'appearance'});}}});
  const footer=M('footer',{class:'prism-quiet-strip','data-dock-section':'wp-footer'},[M('p',{class:'prism-quiet-note',text:tr(c,'wpDisableDesc')}),disBtn]);

  const stickyWrap=M('div',{class:'wp-sticky-card'},[vf]);
  for(const n of[stickyWrap,mediaCard,opticsCard,footer])rt.appendChild(n);
  ct.appendChild(rt);
  controlsReady=true;
  syncAll();

  // Hydrate latest wallpaper config from daemon
  void callW(c,'get-config',{}).then((r)=>{if(!stale()&&r&&r.ok!==false)applyStore(r);},()=>{});
}

function getWallpaperSearchItems(c){
  const gL=tr(c,'tabWallpaper');
  return'wallpaperModule|wpMasterEnable|wp-local-media|wallpaper background image video;wp.local|wpPickFile|wp-local-media|pick file image video mp4 webm local;wp.opacity|wpOpacity|wp-optics|opacity transparency wallpaper;wp.blurPx|wpBlur|wp-optics|blur px wallpaper;wp.dimOverlay|wpDimOverlay|wp-optics|dim overlay contrast wallpaper;wp.convOverlay|wpConvOverlay|wp-optics|conversation overlay contrast wallpaper;wp.fit|wpFit|wp-optics|fit cover contain wallpaper;wp.pauseOnBlur|wpPauseBlur|wp-optics|pause blur video wallpaper;wp.disable|wpDisableBtn|wp-footer|disable hide wallpaper'.split(';').map((row)=>{
    const[k,tk,sec,kw]=row.split('|'),l=tr(c,tk);
    return{id:`wallpaper:${k}`,tab:'wallpaper',key:k,fieldId:k,sectionId:sec,section:sec,sectionLabel:gL,title:l,label:l,keywords:kw.split(' ')};
  });
}
return{render:renderWallpaper,getSearchItems:getWallpaperSearchItems};
});
