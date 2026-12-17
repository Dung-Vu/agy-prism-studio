// AGY Prism Studio Dock -- AI Tab (AI Profiles & Prompt Suggester; zero retired Thought/Enhancer)
(function(G){'use strict';if(!G)return;
const Fn=(x)=>typeof x==='function',S=String;let lPs=[];
const gB=(x)=>x?.bridges||G.__agPrismDockBridges||null,gK=(x)=>x?.uiKit||G.__agPrismDockUiKit||null,gSp=(x)=>x?.specimen||G.__agPrismDockSpecimen||null;
const tx=(x,k,v)=>gB(x)?.tx?.(x,k,v)??/* CH20_ELIDE_START */k/* CH20_ELIDE_END */,add=(p,ls)=>{for(const c of ls)if(c)p.appendChild(c);return p;};
const gCfg=(x)=>gB(x)?.gCfg?gB(x).gCfg(x):/* CH20_ELIDE_START */(x?.state?.cfg||x?.state?.config||x?.cfg||x?.config||{})/* CH20_ELIDE_END */;
const setCfg=(x,k,v,o)=>gB(x)?.setCfg?gB(x).setCfg(x,k,v,o):/* CH20_ELIDE_START */Promise.resolve(x?.patchConfig?x.patchConfig({[k]:v},o||{rerender:false}):{ok:true})/* CH20_ELIDE_END */;
const callD=(x,a,p)=>gB(x).callD(x,a,p),sErr=(x,e,o)=>Fn(x?.showHumanError)?x.showHumanError(e,o):gB(x)?.showHumanError?.(e,{ctx:x,...o});
const pMod=()=>G.__agPrismDockAiProfiles||/* CH20_ELIDE_START */(()=>{try{return typeof require==='function'?require('./dock-tab-ai-profiles.js'):null;}catch{return null;}})()/* CH20_ELIDE_END */;
const setSw=(b,ck)=>{b.setAttribute('aria-checked',ck?'true':'false');b.classList?.toggle?.('is-on',ck);};

function render(ct,x){
  const K=gK(x),d=x?.doc||ct?.ownerDocument||(typeof document!=='undefined'?document:null);if(!ct||!d||!K)return;
  const seq=(Number(ct.__agDockAiSeq)||0)+1;ct.__agDockAiSeq=seq;
  const stale=()=>ct.__agDockAiSeq!==seq,B=gB(x),t=(k,v)=>B?.tx?.(x,k,v)??k,ux=x?.doc?x:{...x,doc:d};
  const E=K.el?K.el(d):/* CH20_ELIDE_START */((tg,cl,s,at,ks)=>{const aS=Array.isArray(s),aA=Array.isArray(at);return K.mk(d,tg,{...(cl?{class:cl}:0),...(!aS&&s!=null&&s!==''?{text:s}:0),...(aS||aA?0:at)},aS?s:(aA?at:ks));})/* CH20_ELIDE_END */,cln=(n)=>K.clr(n);
  const swR=(rc,tk,ck,act,fn)=>K.sw?K.sw(ux,t,rc,tk,ck,act,fn):/* CH20_ELIDE_START */(()=>{const r=K.toggleRow(ux,{reset:false,title:t(tk),checked:ck,rowClass:rc,labelWrapClass:'dock-row-info',labelClass:'dock-row-title',switchClass:'dock-switch',onChange:fn});r.querySelector?.('[role="switch"]')?.setAttribute?.('data-dock-action',act);return r;})()/* CH20_ELIDE_END */;
  cln(ct);

  const pCard=E('section','dock-card','',{'data-dock-group':'llm-profiles','data-dock-section':'ai-profiles-section',id:'ai-profiles-section'});
  const fBody=E('div','dock-card-body'),fCard=E('section','dock-card','',{'data-dock-group':'ai-features','data-dock-section':'ai-bindings-section',id:'ai-bindings-section'},[E('h3','dock-card-title',t('dock.ai.featuresTitle')),fBody]);
  const clrB=E('button','dock-btn dock-btn-sm dock-btn-danger',t('aiClearKeysBtn'),{type:'button','data-dock-action':'clear-all-api-keys','data-field-id':'clear-all-api-keys'});
  const disB=E('button','dock-btn dock-btn-quiet',t('dock.ai.disableTab'),{type:'button','data-dock-action':'disable-ai-module',onClick:()=>{const fn=x?.disableModuleWithUndo||B?.disableModuleWithUndo;if(Fn(fn))void fn({ctx:x,moduleId:'ai',moduleLabel:t('tabAi'),fallbackTab:'appearance'});}});
  const spAi=gSp(x);
  const aiStatus=spAi?.renderSwissStatusHeader?spAi.renderSwissStatusHeader(x,{text:`AI \u00b7 ${t('swStatAiIdle','Needs Setup')}`,meta:'',active:false,testId:'prism-ai-status-bar'}):null;

  const TTL_VALS=[5,15,30,60];
  const st={profiles:[],activeProfileId:'',suggester:{enabled:false,profileId:'',ttlMinutes:15,cacheCount:0}};
  let llmErr=null,mutSeq=0,loadSeq=0,ttlMutSeq=0,sgCacheEl=null,sgTtlSel=null;
  const syncTtlUi=()=>{
    const v=TTL_VALS.includes(Number(st.suggester.ttlMinutes))?Number(st.suggester.ttlMinutes):15;
    if(sgTtlSel)for(const b of Array.from(sgTtlSel.querySelectorAll?.('.seg-btn')||[])){const on=b.getAttribute?.('data-value')===S(v);b.classList?.toggle?.('is-active',on);b.setAttribute?.('aria-pressed',on?'true':'false');}
  };

  const syncAiStatus=()=>{
    if(!aiStatus?.updateStatus)return;
    const av=st.profiles.filter((p)=>p&&p.enabled!==false);
    const bp=av.find((p)=>p.id===(st.suggester.profileId||st.activeProfileId))||av[0];
    const mdl=S(bp?.model||bp?.defaultModel||bp?.name||'').trim();
    const ok=Boolean(bp&&(bp.hasApiKey||bp.keylessAllowed));
    aiStatus.updateStatus({active:ok,text:ok?`${mdl||'AI'} \u00b7 ${t('swStatAiReady','Ready')}`:`AI \u00b7 ${t('swStatAiIdle','Needs Setup')}`,meta:t('aiSugCache',{count:st.suggester.cacheCount||0})});
  };

  ct.appendChild(E('div','dock-tab-panel dock-tab-ai','',{'data-dock-tab':'ai'},[aiStatus,pCard,fCard,E('div','dock-footer-quiet','',{'data-dock-group':'ai-footer','data-dock-section':'ai-footer'},[E('span','dock-muted',t('dock.ai.footerHint')),E('div','dock-footer-actions',[clrB,disB])])].filter(Boolean)));

  const applySt=(s)=>{
    if(!s||typeof s!=='object')return;
    if(Array.isArray(s.profiles)){st.profiles=s.profiles;lPs=s.profiles.slice();}
    if(typeof s.activeProfileId==='string')st.activeProfileId=s.activeProfileId;
    if(s.bindings?.suggester&&typeof s.bindings.suggester==='object')st.suggester={...st.suggester,...s.bindings.suggester};
    else if(s.suggester&&typeof s.suggester==='object')st.suggester={...st.suggester,...s.suggester};
    clrB.hidden=!st.profiles.some((p)=>p.hasApiKey||p.apiKey);
  };
  const avail=()=>st.profiles.filter((p)=>p&&p.enabled!==false),hasEd=()=>pCard.querySelector?.('[data-testid="prism-ai-profile-editor"]');
  const opt=(v,l,sel)=>K.mk(d,'option',{text:l,value:v,attrs:{value:v},...(sel?{selected:true}:0)});

  const openBind=()=>{
    const onS=(r)=>{
      mutSeq++;if(r?.state)applySt(r.state);const sid=r?.profile?.id;
      if(!sid){rAll(true);return null;}
      setCfg(x,'suggesterModule','on');
      return callD(x,'llm-save-bindings',{bindings:{suggester:{enabled:true,profileId:sid}}}).then((br)=>{if(br?.ok!==false&&br?.state)applySt(br.state);rAll(true);x?.toast?.(t('dock.ai.profileSavedBound'),'ok');return{toastHandled:true};},()=>{rAll(true);return{toastHandled:true};});
    };
    if(Fn(pCard.__agOpenInlineEditor))return pCard.__agOpenInlineEditor(null,onS);
    pMod()?.openProfileModal?.(x,null,onS,{container:ct});
  };

  const onMut=(op,p,r)=>{
    mutSeq++;applySt(r?.state||r);rAll(true);
    if(op==='enable')return void x?.toast?.(t('statusSaved'),'ok');
    const nm=p?.name||p?.id||'';
    const acts=r?.undoToken?[{label:t('toastUndo'),primary:true,onClick:async()=>{mutSeq++;const u=await callD(x,'llm-undo-delete',{undoToken:r.undoToken});if(stale())return;if(u&&u.ok!==false){applySt(u.state||u);rAll(true);x?.toast?.(t('aiRestoredProfile'),'ok');}else if(u?.code==='undo_expired')x?.toast?.(t('aiUndoExpired'),'warn');else sErr(x,u||{code:'unknown_error'});}}]:[];
    x?.toast?.(t('aiDeletedPlain',{name:nm}),{durationMs:6000,tone:'info',actions:acts});
  };

  const rFeat=()=>{
    cln(fBody);sgCacheEl=sgTtlSel=null;
    const cfg=gCfg(x),av=avail(),sgOn=cfg.suggesterModule==='on'||cfg.suggesterModule===true||Boolean(st.suggester.enabled);
    const activePid=av.some((p)=>p.id===st.suggester.profileId)?st.suggester.profileId:(av.some((p)=>p.id===st.activeProfileId)?st.activeProfileId:(av[0]?.id||''));
    const bindBox=E('div','dock-binding-box','',{'data-dock-binding-box':'suggester'});
    if(!av.length){
      bindBox.appendChild(E('div','dock-empty-inline',[E('span','dock-muted',t('dock.ai.zeroProfileHint')),E('button','dock-btn dock-btn-primary dock-btn-sm',t('dock.ai.createFirstProfile'),{type:'button','data-dock-action':'llm-create-first-profile',onClick:openBind})]));
    }else{
      const sel=E('select','prism-select dock-input','',{'data-binding-feature':'suggester',onChange:()=>{const pid=sel.value;st.suggester.profileId=pid;st.activeProfileId=pid;void callD(x,'llm-save-bindings',{bindings:{suggester:{enabled:sgOn&&!!pid,profileId:pid}}}).then((r)=>{if(!stale()&&r?.ok!==false){if(r.state)applySt(r.state);syncAiStatus();x?.toast?.(t('statusSaved'),'ok');}});}},[opt('',t('dock.ai.selectProfile'),0),...av.map((p)=>opt(p.id,p.name+((p.model||p.defaultModel)?` (${p.model||p.defaultModel})`:''),activePid===p.id))]);
      sel.value=activePid;
      const bp=av.find((p)=>p.id===activePid),efM=S(bp?.model||bp?.defaultModel||'').trim();
      add(bindBox,[E('div','dock-row is-stacked',[E('span','dock-row-label',t('dock.ai.boundProfile')),sel]),efM?E('div','dock-row dock-effective-model','',{'data-testid':'prism-ai-effective-model-suggester'},[E('span','dock-muted',t('aiEffectiveModel')),E('span','dock-badge-subtle dock-mono',efM)]):0]);
    }

    const curTtl=TTL_VALS.includes(Number(st.suggester.ttlMinutes))?Number(st.suggester.ttlMinutes):15;
    const applyTtl=(mins)=>{
      const v=TTL_VALS.includes(Number(mins))?Number(mins):15,seqT=++ttlMutSeq;
      st.suggester.ttlMinutes=v;syncTtlUi();
      void callD(x,'suggester-prefs-save',{ttlMinutes:v}).then((r)=>{if(!stale()&&r&&r.ok!==false){if(seqT===ttlMutSeq&&typeof r.ttlMinutes==='number'&&r.ttlMinutes>0){st.suggester.ttlMinutes=r.ttlMinutes;syncTtlUi();}if(typeof r.cacheCount==='number'){st.suggester.cacheCount=r.cacheCount;if(sgCacheEl)sgCacheEl.textContent=t('aiSugCache',{count:r.cacheCount});}x?.toast?.(t('statusSaved'),'ok');}else if(!stale()&&r&&r.ok===false)sErr(x,r);});
    };
    sgTtlSel=E('div','seg-group is-row-4','',{'role':'group','data-dock-setting':'ttlMinutes','data-field-id':'ttlMinutes','data-testid':'prism-ai-suggester-ttl','data-seg-count':'4'},TTL_VALS.map((v)=>{
      const on=curTtl===v;
      return E('button','seg-btn'+(on?' is-active':''),`${v}m`,{type:'button','data-value':S(v),'aria-pressed':on?'true':'false','data-testid':`prism-ai-suggester-ttl-${v}`,onClick:()=>applyTtl(v)});
    }));
    sgCacheEl=E('span','dock-muted',t('aiSugCache',{count:st.suggester.cacheCount||0}),{'data-testid':'prism-ai-suggester-cache-badge'});
    const clrSgBtn=E('button','dock-btn dock-btn-sm',t('aiClearCache'),{type:'button','data-dock-action':'suggester-clear-cache','data-testid':'prism-ai-clear-suggester-cache',onClick:()=>{
      clrSgBtn.disabled=true;
      void callD(x,'suggester-clear-cache',{}).then((r)=>{
        if(stale())return;clrSgBtn.disabled=false;
        if(r&&r.ok!==false){st.suggester.cacheCount=0;if(sgCacheEl)sgCacheEl.textContent=t('aiSugCache',{count:0});syncAiStatus();x?.toast?.(t('aiCacheCleared'),'ok');}
        else sErr(x,r||{code:'bridge_offline'});
      },(e)=>{if(!stale()){clrSgBtn.disabled=false;sErr(x,e||{code:'bridge_offline'});}});
    }});

    const sgBlk=E('div','dock-subblock','',{'data-dock-feature':'suggester','data-field-id':'suggesterModule'},[
      swR('dock-row','dock.ai.promptSuggester',sgOn,'toggle-suggester',(on,b)=>{
        const av0=avail();if(on&&!av0.length){setSw(b,false);return openBind();}
        const pid=activePid||av0[0]?.id||'';
        st.suggester.enabled=on&&!!pid;
        setCfg(x,'suggesterModule',on&&!!pid?'on':'off');
        void callD(x,'llm-save-bindings',{bindings:{suggester:{enabled:on&&!!pid,profileId:pid}}}).then((r)=>{if(!stale()&&r?.ok!==false&&r?.state){applySt(r.state);syncAiStatus();}});
      }),
      bindBox,
      E('div','dock-row is-stacked','',{'data-field-id':'ttlMinutes','data-prism-control':'ttlMinutes'},[E('span','dock-row-label',t('aiSugTtl')),sgTtlSel]),
      E('div','dock-ai-meta-bar',[sgCacheEl,clrSgBtn]),
    ]);
    fBody.appendChild(sgBlk);
  };

  let loadLlm=()=>{};
  const rProf=(force)=>{
    if(!force&&hasEd())return;
    if(llmErr&&!st.profiles.length&&!pCard.__agAiEditor?.isDirty?.()){cln(pCard);add(pCard,[E('h3','dock-card-title',t('dock.ai.profilesTitle')),Fn(K.loadErrCard)?K.loadErrCard(ux,llmErr,()=>void loadLlm(),'prism-ai-load-error','prism-ai-load-retry'):E('div','dock-human-error','',{role:'alert','data-testid':'prism-ai-load-error'},[E('div','err-what',t('loadFailed'))])]);return;}
    const m=pMod();
    if(Fn(m?.renderProfilesGroup))m.renderProfilesGroup(pCard,x,st,{isStale:stale,modalContainer:ct,onStateChange:(n)=>{mutSeq++;if(n)applySt(n);rAll(true);},onProfileMutated:onMut});
    else{cln(pCard);add(pCard,[E('h3','dock-card-title',t('dock.ai.profilesTitle')),E('p','dock-muted',t('dock.ai.profilesUnavailable'))]);}
  };
  const rAll=(force)=>{if(!stale()){syncAiStatus();rProf(force);rFeat();}};

  clrB.addEventListener('click',()=>{
    const cnt=st.profiles.filter((p)=>p.hasApiKey||p.apiKey).length||st.profiles.length;
    const go=async()=>{mutSeq++;try{const r=await callD(x,'ai-clear-keys',{});if(!r||r.ok===false){sErr(x,r||{code:'config_write_failed'});return false;}if(r.state)applySt(r.state);else{st.profiles=st.profiles.map((p)=>({...p,apiKey:'',hasApiKey:false}));st.suggester.enabled=false;lPs=st.profiles.slice();}clrB.hidden=true;if(r.config&&typeof r.config==='object')try{Object.assign(gCfg(x),r.config);}catch{}rAll(true);x?.toast?.(t('aiKeysCleared'),'ok');return true;}catch(e){sErr(x,e||{code:'bridge_offline'});return false;}};
    Fn(x?.openModal)?x.openModal({title:t('aiClearKeysTitle'),body:t('aiClearKeysDesc'),confirmText:t('aiClearKeysConfirm',{count:cnt}),cancelText:t('dock.common.cancel'),danger:true,onConfirm:go}):void go();
  });

  rAll();
  loadLlm=()=>{
    llmErr=null;const reqMut=mutSeq,reqLoad=++loadSeq;
    const onFail=(e)=>{if(stale()||mutSeq!==reqMut||loadSeq!==reqLoad)return;llmErr=e||{code:'bridge_offline'};if(!hasEd())rProf(true);};
    return callD(x,'llm-state',{}).then((s)=>{if(stale()||mutSeq!==reqMut||loadSeq!==reqLoad)return;if(s&&s.ok!==false){llmErr=null;applySt(s);rAll();}else onFail(s);},onFail);
  };
  void loadLlm();
  const initTtlSeq=ttlMutSeq;
  void callD(x,'suggester-prefs-get',{}).then((r)=>{
    if(stale()||!r||r.ok===false)return;
    if(ttlMutSeq===initTtlSeq&&typeof r.ttlMinutes==='number'&&r.ttlMinutes>0){st.suggester.ttlMinutes=r.ttlMinutes;syncTtlUi();}
    if(typeof (r.cacheCount??r.count)==='number')st.suggester.cacheCount=Number(r.cacheCount??r.count)||0;
    if(sgCacheEl)sgCacheEl.textContent=t('aiSugCache',{count:st.suggester.cacheCount});
    syncAiStatus();
  },()=>{});
}

const ASRCH='ai-llm-profiles|ai-profiles-section|dock.ai.profilesTitle|ai api key account openai;ai-prompt-suggester|ai-bindings-section|dock.ai.promptSuggester|prompt suggester autocomplete|suggesterModule;ai-suggester-ttl|ai-bindings-section|aiSugTtl|suggester cache ttl clear minutes|ttlMinutes;ai-clear-keys|ai-footer|aiClearKeysBtn|clear api keys|clear-all-api-keys;ai-disable-module|ai-footer|dock.ai.disableTab|disable hide ai'.split(';');
function getSearchItems(x){
  const b=ASRCH.map((r)=>{const[id,sec,tk,kw,k]=r.split('|');return{id,tab:'ai',section:sec,sectionId:sec,sectionLabel:tx(x,'tabAi'),fieldId:k||sec,...(k&&!k.includes('-')?{key:k}:null),label:tx(x,tk),keywords:kw};});
  return[...b,...lPs.filter((p)=>p?.id).map((p)=>({id:`ai-profile:${p.id}`,tab:'ai',section:'ai-profiles-section',sectionId:'ai-profiles-section',sectionLabel:tx(x,'dock.ai.profilesTitle'),fieldId:p.id,label:p.name||p.id,keywords:[p.name,p.model||p.defaultModel,'ai'].filter(Boolean).join(' ')}))];
}
const mod=Object.freeze({id:'ai',render,getSearchItems});
G.__agPrismDockModules=G.__agPrismDockModules||{};G.__agPrismDockModules.ai=mod;
if(typeof window!=='undefined'&&window!==G){window.__agPrismDockModules=window.__agPrismDockModules||{};window.__agPrismDockModules.ai=mod;}
if(typeof module==='object'&&module.exports)module.exports=mod;
})(typeof globalThis!=='undefined'?globalThis:typeof window!=='undefined'?window:this);
