// AGY Prism Studio Dock -- System Subtab: Optional Tabs & Modules Manager (zero DLC / Codex Suite)
(function(G){'use strict';
const BO='bridge_offline';
const PRIMARY=['wallpaper','mascot','ai'];
const M={wallpaper:['tabWallpaper','modDescWallpaper'],mascot:['tabMascot','modDescMascot'],ai:['tabAi','modDescAi']};
const IMP={'high-gpu':['modTagGpu','dock-tag-gpu'],medium:['modTagMedium','dock-tag-medium'],light:['modTagLight','dock-tag-light']};
const impactOf=(m)=>{const ts=m?.tags||[];return IMP[m?.impactLevel]||(ts.includes?.('canvas-gpu')||ts.includes?.('gpu')?IMP['high-gpu']:ts.includes?.('pure-css')||ts.includes?.('css')?IMP.light:IMP.medium);};
const gB=(x)=>x?.bridges||G.__agPrismDockBridges,gK=(x)=>x?.uiKit||G.__agPrismDockUiKit,gSp=(x)=>x?.specimen||G.__agPrismDockSpecimen;
const tx=(x,k,v)=>(gB(x)?.tx||/* CH20_ELIDE_START */((a,b,c)=>a?.t?.(b,c)||c||b)/* CH20_ELIDE_END */)(x,k,v);
const CACHE=new WeakMap();
const fpOf=(cr,lang)=>{try{return JSON.stringify([lang||'',cr?.modules||[]]);}catch{return'';}};

function renderModules(ct,ctx){
  const d=ctx?.doc||ct?.ownerDocument||(typeof document!=='undefined'?document:null);if(!ct||!d)return;
  const k=gK(ctx),b=gB(ctx),t=(k0,v0)=>tx(ctx,k0,v0),s=(k0)=>t('dock.sys.'+k0);
  const clr=(n)=>(k?.clr||b?.clearNode||/* CH20_ELIDE_START */((e)=>{if(e)e.textContent='';})/* CH20_ELIDE_END */)(n);
  const E=(tg,o,ks)=>k?.mk?k.mk(d,tg,o,ks):Object.assign(d.createElement(tg),typeof o==='string'?{className:o,textContent:typeof ks==='string'?ks:''}:{className:o?.class||'',textContent:o?.text||''});
  const dv=(cl,ks,at)=>E('div',at?{class:cl,...at}:cl,ks),sp=(cl,t1)=>E('span',cl,t1),sc=(id,tit,ks,at)=>E('section',{class:'dock-card',...at,'data-dock-section':id},[tit?E('h3','dock-card-title',tit):0,...ks]);
  const dk=(a,p)=>(b?.callD||((c,m,q)=>Promise.resolve(c?.callDock?c.callDock(m,q||{}):{ok:false})))(ctx,a,p);
  const er=(e,cb)=>ctx?.showHumanError?ctx.showHumanError(e,cb?{onRetry:cb}:{}):b?.showHumanError?.(e,{ctx,onRetry:cb});
  const seq=(Number(ct.__agDockSysModSeq)||0)+1;ct.__agDockSysModSeq=seq;
  const st=(ctx&&ctx.state)||{},stale=()=>ct.__agDockSysModSeq!==seq||(st.activeSubtab&&st.activeSubtab!=='modules');
  const cacheKey=(ctx&&ctx.state&&typeof ctx.state==='object')?ctx.state:ct;
  const cfg=st.config||st.cfg||{};
  const curLang=()=>String(st.lang||ctx?.lang||cfg.language||cfg.lang||'vi');
  const mLbl=(id)=>M[id]?t(M[id][0]):id;
  const ver=String(ctx?.version||st.version||G.__agPrism?.version||'1.1.0').replace(/^v/i,'');
  const okReload=(r,msg,tn='ok')=>{ctx?.toast?.(msg,tn);ctx?.refresh?.(r?.config?{config:r.config}:{});void load();};
  const callB=(btn,act,pay,okFn,errFn)=>{btn.disabled=true;void dk(act,pay).then((r)=>{if(stale())return;btn.disabled=false;r?.ok?okFn(r):errFn(r);},(e)=>{if(stale())return;btn.disabled=false;errFn(e);});};

  clr(ct);
  const statHost=dv('dock-slot',[],{'data-dock-section':'modules-status'});
  const tree=dv('dock-slot',[],{id:'prism-dock-section-modules','data-dock-section':'modules','data-prism-control':'hiddenDockTabs'});
  ct.appendChild(statHost);
  ct.appendChild(tree);

  const mkMod=(m)=>{
    const mEn=!!m.enabled,lbl=mLbl(m.id),dKey=M[m.id]?.[1],[ik,ic]=impactOf(m),rl=()=>{if(!stale())void load();};
    const sw=E('button',{class:'dock-switch'+(mEn?' is-on':''),type:'button',role:'switch','aria-checked':mEn?'true':'false','aria-label':lbl,'data-dock-action':'module-toggle','data-module-id':m.id,on:{click:(ev)=>{
      ev?.stopPropagation?.();const nx=sw.getAttribute('aria-checked')!=='true';sw.disabled=true;
      if(!nx){
        const o={moduleId:m.id,moduleLabel:lbl,fallbackTab:'system',onAfterDisable:rl,onAfterUndo:rl};
        void Promise.resolve(ctx?.disableModuleWithUndo?ctx.disableModuleWithUndo(o):b?.disableModuleWithUndo?.({ctx,...o})).finally(()=>{if(!stale())sw.disabled=false;});
        return;
      }
      callB(sw,'module-enable',{moduleId:m.id},(r)=>{sw.setAttribute('aria-checked','true');sw.classList?.add?.('is-on');okReload(r,`${lbl}: ${t('dock.common.enabled')}`);},(e)=>er(e||{code:'unknown_error'}));
    }}});
    const titRow=dv('module-name-row',[sp('swiss-signal-dot'+(mEn?'':' is-off'),''),E('strong','module-name',lbl)]);
    return dv('dock-mod-card',[
      dv('dock-mod-head',[dv('dock-row-info',[titRow,dKey?sp('ctrl-desc',t(dKey)):0,dv('dock-mod-tags',[sp('micro-badge '+(mEn?ic:'dock-tag-zero'),t(mEn?ik:'modTagZero'))])]),sw]),
    ],{'data-module-id':m.id,'data-module-group':'standalone'});
  };

  const paint=(cr)=>{
    const ms=(Array.isArray(cr?.modules)?cr.modules:[]).filter((m)=>PRIMARY.includes(m?.id));
    if(!ms.length){tree.appendChild(E('p','dock-muted',s('noModules')));return;}
    const spMod=gSp(ctx);
    clr(statHost);
    if(spMod?.renderSwissStatusHeader){
      const enCnt=ms.filter((m)=>m&&m.enabled).length;
      statHost.appendChild(spMod.renderSwissStatusHeader(ctx,{text:`${enCnt}/${ms.length} ${t('swStatModRun','Modules Active')}`,meta:`v${ver}`,active:enCnt>0,testId:'prism-sys-status-bar'}));
    }
    tree.appendChild(sc('modules-standalone',`01 / ${t('sysModGrpStandalone')}`,[E('p','ctrl-desc',t('sysModPrimaryDesc')),dv('dock-module-list',ms.map(mkMod))]));
  };

  let hasData=false,lastFp='',loadSeq=0;
  const cached=cacheKey?CACHE.get(cacheKey):null;
  if(cached?.cr&&Array.isArray(cached.cr.modules)){
    paint(cached.cr);hasData=true;lastFp=fpOf(cached.cr,curLang());
  }else{
    const hidSet=new Set(String(cfg.hiddenDockTabs||'').split(',').map((x)=>x.trim()).filter(Boolean));
    const fallbackMods=PRIMARY.map((id)=>({id,enabled:!hidSet.has(id),impactLevel:id==='wallpaper'?'high-gpu':(id==='mascot'?'medium':'light')}));
    paint({modules:fallbackMods});hasData=true;
  }

  async function load(){
    const lSeq=++loadSeq;
    const cr=await dk('modules-catalog',{}).catch((e)=>({ok:false,code:BO,error:String(e?.message||e||'')}));
    if(stale()||lSeq!==loadSeq)return;
    if(!cr||cr.ok===false||!Array.isArray(cr.modules))return;
    if(cacheKey)CACHE.set(cacheKey,{cr});
    const nxFp=fpOf(cr,curLang());
    if(!hasData||nxFp!==lastFp){clr(tree);paint(cr);hasData=true;lastFp=nxFp;}
  }
  void load();
}

function getModulesSearchItems(ctx){
  const sL=tx(ctx,'sysSubModules');
  return[{id:'sys-modules',tab:'system',subtab:'modules',subTab:'modules',key:'hiddenDockTabs',section:'modules',sectionId:'modules',sectionLabel:sL,fieldId:'hiddenDockTabs',label:tx(ctx,'sysSubModules'),keywords:'module tab wallpaper mascot ai hidden'}];
}
const api=Object.freeze({renderModules,getModulesSearchItems});
G.__agPrismDockSystemModules=api;
if(typeof window!=='undefined'&&window!==G)window.__agPrismDockSystemModules=api;
if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:window);
