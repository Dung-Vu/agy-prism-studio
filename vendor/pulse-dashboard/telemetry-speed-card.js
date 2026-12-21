// Optional Independent Speed Card (#speed-card), Bottom-Bar Metrics & Side-Panel CID Helper (Channel 13)
(function(R,F){const A=F(R);if(R){R.__agCsTelemetrySpeedCard=A;R.__agCsSideQuestionCid=A.sideQuestionCid}if(typeof window!=="undefined"&&window&&window!==R){window.__agCsTelemetrySpeedCard=A;window.__agCsSideQuestionCid=A.sideQuestionCid}if(typeof module==="object"&&module.exports)module.exports=A})(typeof globalThis!=="undefined"?globalThis:typeof window!=="undefined"?window:this,function(G){"use strict";
const SPEED_CARD_ATTR="data-ag-cs-telemetry-speed-card",METRIC_KEYS=Object.freeze(["auto","five","week","speed","ttft","cache","tokens","context"]),MS=new Set(METRIC_KEYS),EX=[["winTps","speed-win-tps"],["sessTps","speed-sess-tps"],["cacheHit","speed-cache"]];
const LOCALES_TABLE=Object.freeze(Object.fromEntries([["vi","Tốc độ xử lý|Độ trễ đầu (TTFT)|Tốc độ mới nhất|Cửa sổ 5 bước|Tốc độ phiên|Tỷ lệ Cache"],["en","Throughput|TTFT|Latest Rate|5-Step Window|Session TPS|Cache Hit"]].map(([l,r])=>{const[speedHeading,ttft,latestRate,winTps,sessTps,cacheHit]=r.split("|");return[l,Object.freeze({speedHeading,ttft,latestRate,winTps,sessTps,cacheHit})]})));
const LOCALES=Object.freeze(Object.keys(LOCALES_TABLE));
const tq=(n,t)=>String(n?.tagName||"").toUpperCase()===t,iN=v=>typeof v==="number"&&Number.isFinite(v),st=(e,v)=>{const s=""+v;if(e&&e.textContent!==s)e.textContent=s},gA=(e,k)=>e?.getAttribute?.(k),kd=e=>e?.children||e?.childNodes||[];
const fI=(r,id)=>!r||!id?null:r.getElementById?.(id)||r.querySelector?.("#"+id)||[...kd(r)].reduce((a,c)=>a||(c?.nodeType===1&&(c.id===id||gA(c,"id")===id)?c:c?.nodeType===1?fI(c,id):null),null);
const fD=(dl,dd,k)=>dl?.querySelector?.(`dt[data-sc-i18n="${k}"]`)||(tq(dd?.previousElementSibling,"DT")?dd.previousElementSibling:null)||(()=>{const ks=kd(dl);for(let i=1;i<ks.length;i++)if(ks[i]===dd&&tq(ks[i-1],"DT"))return ks[i-1];return null})();
const nL=(r,w)=>{
  const cl=v=>(""+(v||"")).trim(),lc=v=>cl(v).toLowerCase().replace(/_/g,"-");
  let o=cl(r),s=lc(o);
  if(!s||s==="auto"){const nv=(w||G)?.navigator;o=cl(nv?.languages?.[0]||nv?.language);s=lc(o)}
  if(!s||s==="auto")return"en";
  const ic=(w||G)?.__agCsI18nCore;
  if(typeof ic?.normalizeLanguage==="function")return ic.normalizeLanguage(o,"en")==="vi"?"vi":"en";
  return/^(?:vi(?:$|-)|vietnamese$|ti[eế]ng[\s-]*vi[eệ]t$)/.test(s)?"vi":"en";
};
const lI=(r,w)=>LOCALES.indexOf(nL(r,w));
const gL=(x,w)=>x&&typeof x==="object"?{...(LOCALES_TABLE[nL(x.lang||x.language,w)]||LOCALES_TABLE.en),...x}:LOCALES_TABLE[nL(x,w)]||LOCALES_TABLE.en;
const ensR=(doc,sc,lb)=>{
  if(!doc||!sc)return null;
  const t=gL(lb),dl=sc.querySelector?.("dl")||[...kd(sc)].find(n=>tq(n,"DL"))||sc.appendChild(doc.createElement("dl"));
  const ttft=fI(sc,"ttft"),latestRate=fI(sc,"latest-rate"),rows={ttft,latestRate};
  t.ttft&&st(fD(dl,ttft,"ttft"),t.ttft);t.latestRate&&st(fD(dl,latestRate,"latestRate"),t.latestRate);
  for(const[k,id]of EX){let dd=fI(sc,id),dt=dd?fD(dl,dd,k):null;if(!dd){dt=doc.createElement("dt");dd=doc.createElement("dd");dd.setAttribute("id",id);dd.id=id;st(dd,"—");dl.appendChild(dt);dl.appendChild(dd)}if(dt&&t[k]){dt.setAttribute("data-sc-i18n",k);st(dt,t[k])}rows[k]=dd}
  return{dl,rows};
};
const brk=r=>!r?0:r===2||r==="2"||/^(?:critical|severe|high)$/.test(r)?2:r===1||r==="1"||r===!0||/^(?:warn|warning|mild)$/.test(r)?1:typeof r==="object"?(r.broken===!1||r.level===0?0:(r.level===2||/^(?:critical|severe)$/.test(r.severity)||r.severe===!0||(iN(r.drop)&&r.drop>=.35))?2:1):0;
const syncSC=(sr,sn,lb,h)=>{
  if(!sr)return null;
  const sc=fI(sr,"speed-card"),doc=h?.doc||sc?.ownerDocument||sr.ownerDocument||(typeof document!=="undefined"?document:null);
  doc&&sc&&ensR(doc,sc,lb);
  const sp=sn?.speed&&typeof sn.speed==="object"?sn.speed:{},fn=k=>typeof h?.[k]==="function"&&h[k],fS=fn("fmtSec")||(v=>`${v.toFixed(2)}s`),fT=fn("fmtTps")||(v=>`${v.toFixed(1)} tok/s`),fP=fn("fmtPct")||(v=>`${(v>1&&v<=100?v:v*100).toFixed(1)}%`);
  const wT=sp.windowTps??sp.tps,sT=sp.sessionTps,lT=sp.latestTps,tf=iN(sp.ttftSeconds)&&sp.ttftSeconds>=0?sp.ttftSeconds:null,co=sp.cache&&typeof sp.cache==="object"?sp.cache:null,hr=co?.latestHitRate??co?.hitRate??sp.cacheHitRate;
  const sf=(id,v)=>{const e=fI(sc||sr,id);e&&st(e,v);return e};
  sf("ttft",tf!=null?fS(tf):"—");sf("latest-rate",iN(lT)&&lT>0?fT(lT):"—");sf("speed-win-tps",iN(wT)&&wT>0?fT(wT):"—");sf("speed-sess-tps",iN(sT)&&sT>0?fT(sT):"—");
  const ce=sf("speed-cache",iN(hr)&&hr>=0?fP(hr):"—");if(ce){const w=brk(co?.latestBreak??sp.cacheBreak);w===1||w===2?ce.setAttribute?.("data-warn",w):ce.removeAttribute?.("data-warn")}
  return{sCard:sc,ttftSec:tf,latestTps:iN(lT)?lT:null,winTps:iN(wT)?wT:null,sessTps:iN(sT)?sT:null,hitRate:iN(hr)?hr:null};
};
const pM=r=>{if(r==null)return null;const ps=typeof r==="string"?(r.trim()?r.split(","):null):Array.isArray(r)?r:r instanceof Set?[...r]:null;if(!ps)return null;const o=new Set();for(const x of ps){const k=(""+(x||"")).trim().toLowerCase();MS.has(k)&&o.add(k)}return o.size?o:null};
const GRE=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const RMRE=/^(?:ssh|remote|wsl|dev-container):/i,RMTI=/\[(?:SSH|WSL|Dev Container|Tunnel|Codespaces)(?::|\]|\s)/i;
const isLocalEst=(s)=>!!(s&&(s.connection==="local-estimate"||s.source==="local-estimate"));
const tsMs=(v,fb=NaN)=>{if(iN(v))return v;const t=Date.parse(v||"");return iN(t)?t:fb};
const ctxTs=(s)=>tsMs(s?.speed?.context?.sampledAt);
const quotaTs=(s)=>tsMs(s?.quotaUpdatedAt,0);
const isValidSnap=(cid,snap,prev)=>{
  if(!snap||typeof snap!=="object")return false;
  const rid=snap?.speed?.conversationId;
  if(rid&&rid!==cid)return false;
  if(prev&&typeof prev==="object"){
    const sE=isLocalEst(snap),pE=isLocalEst(prev);
    if(sE!==pE)return!sE;
  }
  const snapTs=tsMs(snap?.speed?.context?.sampledAt),prevTs=tsMs(prev?.speed?.context?.sampledAt);
  return!(snap?.speed&&iN(snapTs)&&iN(prevTs)&&snapTs<prevTs);
};
const QCL=/claude|anthropic|sonnet|opus|haiku|gpt|openai|\bo[134]\b|(?:^|[-_\s])3p(?:$|[-_\s])|third[-_\s]?party/i;
const QGM=/gemini|google|neon|carbon|hydrogen|argon|helium|orchestrator|wtu|pro|flash/i;
const qPK=g=>{const m=t=>QCL.test(t)?"claude":QGM.test(t)?"gemini":"";return m([g.id,g.groupId,g.name,g.label,g.displayName,g.windows?.["5h"]?.id,g.windows?.weekly?.id].filter(Boolean).join(" "))||(g.description?m(g.description):"")||(""+(g.id||"")).trim()};
const uWin=w=>!!(w&&w.available===true&&w.disabled!==true&&(w.remaining!=null||w.amount!=null));
const pWin=(a,b)=>{const ao=uWin(a),bo=uWin(b);if(!bo)return a||b;if(!ao)return b;const ar=tsMs(a.resetAt),br=tsMs(b.resetAt);if(iN(ar)&&iN(br)&&ar!==br)return br>ar?b:a;return b.remaining!=null&&(a.remaining==null||b.remaining<=a.remaining)?b:a};
const normQG=gs=>{
  if(!Array.isArray(gs)||!gs.length)return gs;
  const mp=new Map();
  let chg=false;
  for(const g of gs){
    if(!g||typeof g!=="object"){chg=true;continue}
    const k=qPK(g),nm=k==="claude"?"Claude / GPT":k==="gemini"?"Gemini":g.name;
    const ng=k&&(g.id!==k||g.name!==nm)?{...g,id:k,name:nm}:g;
    if(ng!==g)chg=true;
    const rk=k||Symbol(),pv=mp.get(rk);
    if(!pv){mp.set(rk,ng);continue}
    chg=true;
    const w={...(pv.windows||{})};
    for(const wk of["5h","weekly"]){const pw=pWin(pv.windows?.[wk],ng.windows?.[wk]);if(pw)w[wk]=pw}
    mp.set(rk,{...pv,name:pv.id==="claude"?"Claude / GPT":pv.id==="gemini"?"Gemini":(pv.name||ng.name),description:pv.description||ng.description||"",windows:w});
  }
  return chg?[...mp.values()]:gs;
};
const syncQuotaGroups=(s,box,fr=false)=>{
  if(!s||typeof s!=="object"||isLocalEst(s))return s;
  const isM=typeof box?.get==="function",qc=s.quotaContext||"",cur=isM?box.qg:box.q;
  let cQc=isM?(box.quotaContext||""):(cur?.qc||"");
  if(qc&&cQc&&qc!==cQc){if(isM){box.clear();delete box.qg}else box.q=null;cQc=""}
  const hasG=Array.isArray(s.groups)&&s.groups.length>0,ng=hasG?normQG(s.groups):s.groups,qt=tsMs(s?.quotaUpdatedAt,0),c2=isM?box.qg:box.q;
  const cGs=c2?.gs?normQG(c2.gs):c2?.gs;
  if(c2&&cGs!==c2.gs)c2.gs=cGs;
  const setQ=(q0,s0,g0)=>{if(isM)box.qg={qt:q0,iso:s0,gs:g0};else box.q={qc:qc||cQc,qt:q0,iso:s0,gs:g0}};
  const mQ=()=>s.groups!==c2.gs||s.quotaUpdatedAt!==c2.iso?{...s,groups:c2.gs,...(c2.iso?{quotaUpdatedAt:c2.iso}:{})}:s;
  if(hasG){
    if(!c2||(qc&&!cQc))setQ(qt,s.quotaUpdatedAt||null,ng);
    else if(qt>0?(c2.qt<=0||qt>=c2.qt):(!(c2.qt>0&&cGs?.length)&&fr))setQ(qt>0?qt:0,qt>0?s.quotaUpdatedAt:null,ng);
    else if(qt>0||(c2.qt>0&&cGs?.length))return mQ();
  }else if(c2&&(!qc||!cQc||qc===cQc))return mQ();
  return ng!==s.groups?{...s,groups:ng}:s;
};
const readReactCid=(n)=>{
  for(let c=n,i=0;c&&i<4;c=c.parentElement,i++){
    for(const k in c){
      if(k[0]==="_"&&k.startsWith("__react")&&c[k]?.return){
        for(let f=c[k],s=0;f&&s<24;f=f.return,s++){
          const p=f.memoizedProps||f.pendingProps,v=p?.cascadeId||p?.conversationId||p?.activeConversationId;
          if(typeof v==="string"&&GRE.test(v))return v;
        }
      }
    }
  }
  return null;
};
const readDomCid=(n,cidAttr='data-cascade-id',cvSel='[data-testid="conversation-view"]')=>{
  const cidS=`[${cidAttr}]`,c=gA(n?.closest?.(cidS),cidAttr);
  if(c&&GRE.test(c))return c;
  const cv=n?.closest?.(cvSel),cc=gA(cv,cidAttr)||gA(cv?.querySelector?.(cidS),cidAttr);
  return cc&&GRE.test(cc)?cc:readReactCid(cv||n);
};
const readCtxState=(x)=>x?{u:iN(x.usedTokens)?x.usedTokens:null,f:iN(x.usedFraction)?x.usedFraction:null,c:!!(x.compacted||x.estimatedAfterCompaction)}:null;
const isCompactDrop=(b,s)=>{const x=s?.speed?.context,q=x&&!isLocalEst(s)?readCtxState(x):null;return!!(q&&((q.c&&(!b||!b.c||(q.u!==null&&b.u!==null&&q.u<b.u*.85)))||(b&&b.u>0&&q.u!==null&&q.u<b.u*.72)||(b&&b.f>.15&&q.f!==null&&q.f<b.f-.12)))};
const readInputText=(n,ibSel='[data-testid="agent-input-box"]')=>{const b=n?.closest?.(ibSel),ed=(b&&b.querySelector?.('[contenteditable="true"],textarea,input'))||n;return String(ed?.value??ed?.innerText??ed?.textContent??"").replace(/\u200B/g,"").trim()};
const hasBusyButton=(d,sel)=>{const e=d?.querySelector?.(sel);return!!(e&&e.hidden!==true&&e.style?.display!=="none")};
const isRemoteHost=(w,d,lm,lastSnap)=>{
  if(lm?.remote||w?.__agPrismRemoteAuthority||RMRE.test(gA(d?.documentElement,"data-ag-prism-scope")||"")||RMRE.test(lastSnap?.scopeKey||""))return true;
  const href=String((w?.location?.href||"")+(w?.location?.search||""));
  return/(?:remoteAuthority|ssh-remote|vscode-remote|dev-container)/i.test(href)||RMTI.test(String(d?.title||""));
};
const URE=/\/c\/([0-9a-f-]{36})/i;
const routeKey=(w)=>{const l=w?.location;return l?`${l.href||""}|${l.pathname||""}|${l.hash||""}`:""};
const extractUrlCid=(w)=>{const l=w?.location,m=(typeof l?.pathname==="string"&&l.pathname.match(URE))||(typeof l?.href==="string"&&l.href.match(URE));return m?m[1]:null};
const clearNavPend=(nv)=>{nv.pNC=null;nv.pNE=0;nv.pNA=0;nv.pNS.clear()};
const syncNavPending=(nv,w,lvI,doc,ml)=>{
  const cH=routeKey(w),uC=cH!==nv.lHr,cU=extractUrlCid(w)||"",uU=!!(cU&&cU!==nv.lUC);
  if(uC)nv.lHr=cH;
  if(ml){if(nv.pNC)clearNavPend(nv);if(cU)nv.lUC=cU;return{uC,cU,uU:false}}
  if(uU){
    nv.pNS.clear();
    if(nv.lUC)nv.pNS.add(nv.lUC);
    for(const it of lvI){nv.pNS.add(readDomCid(it.host));if(it.cid)nv.pNS.add(it.cid)}
    if(doc){const cs=typeof doc.querySelectorAll==="function"?Array.from(doc.querySelectorAll("[data-cascade-id]")):[];if(!cs.length&&typeof doc.querySelector==="function"){const o=doc.querySelector("[data-cascade-id]");if(o)cs.push(o)}for(const el of cs)nv.pNS.add(gA(el,"data-cascade-id"))}
    nv.pNS.delete(null);nv.pNS.delete("");nv.pNS.delete(cU);
    nv.nEp++;nv.pNC=cU;nv.pNE=nv.nEp;nv.pNA=Date.now();nv.lUC=cU;
  }else if(uC&&!cU){if(nv.pNC||nv.lUC){nv.nEp++;clearNavPend(nv)}nv.lUC=""}
  if(nv.pNC&&(!cU||cU===nv.pNC)&&(lvI.some((it)=>readDomCid(it.host)===nv.pNC)||Date.now()-nv.pNA>4500))clearNavPend(nv);
  return{uC,cU,uU};
};
const resolveNavCid=(nv,n,w,ml,domOv,skipUrl)=>{
  try{
    const c=domOv!==void 0?domOv:readDomCid(n),rawU=extractUrlCid(w)||null,u=ml||skipUrl?null:rawU;
    if(!ml&&nv.pNC&&nv.pNE===nv.nEp&&(!rawU||rawU===nv.pNC)){
      if(c===nv.pNC){clearNavPend(nv);return c}
      if(Date.now()-nv.pNA<=4500&&(!c||nv.pNS.has(c)||!nv.pNS.size))return nv.pNC;
    }
    return c||u||null;
  }catch{return null}
};
const buildEstSnap=(model,usedTokens,nw)=>({connection:"local-estimate",speed:{model,tps:null,latestTps:null,ttftSeconds:null,rounds:0,cacheHitRate:null,totalTokens:usedTokens,context:{model,usedTokens,maxTokens:null,usedFraction:null,sampledAt:nw}},groups:[]});
const recordLastMetrics=(lm,qBox,cid,sn,inc,sig,tr)=>{
  if(!sn||typeof sn!=="object"||isLocalEst(sn))return null;
  if(!qBox&&sn.quotaContext&&sn.quotaContext!==lm.quotaContext){lm.clear();delete lm.qg;lm.quotaContext=sn.quotaContext}
  sn=syncQuotaGroups(sn,qBox||lm,true);
  const tr0=tr||sn.transport||(sn.connection==="renderer-proxy"?"renderer-proxy":"");
  const px=tr0==="renderer-proxy"?true:(sn.connection==="live"&&!tr0?false:null);
  const ck=cid||"",wasRm=!!lm.remote;
  if(RMRE.test(sn.scopeKey||""))lm.remote=true;
  lm.delete(ck);lm.set(ck,{at:Date.now(),snap:sn,inc:!!inc,sig:typeof sig==="string"?sig:(typeof sn.sig==="string"?sn.sig:""),tr:tr0});
  if(lm.size>16)lm.delete(lm.keys().next().value);
  return{px,resched:!wasRm&&lm.remote};
};
const mergeCarrySnap=(sy,pv,ctx,qBox)=>{
  const same=pv?.quotaContext===ctx,ks=same&&!sy.speed&&pv?.speed,kc=same&&!sy.conversations?.length&&pv?.conversations?.length;
  return syncQuotaGroups(ks||kc?{...sy,...(ks?{speed:pv.speed}:{}),...(kc?{conversations:pv.conversations}:{})}:sy,qBox,true);
};

// Read-only /btw & side-panel cascadeId resolver (embedded in Ch13 without adding registry files)
const TAB_RE=/^side[_-]?question__([0-9a-f-]{36})$/i;
const sqTid=id=>`[data-testid="${id}"]`;
const SQ_P=sqTid("side-question-panel"),SQ_CV=sqTid("conversation-view"),SQ_AUX=sqTid("aux-pane-split");
const SQ_BODY="[data-side-panel-body]",SQ_CID="data-cascade-id",SQ_TAB="data-tab-id",SQ_STORE_KEY="__agPrismSqStoreRef";
const STRICT_SIDE_SEL="panel,conversation,tab-conversation,tab-content,tab-composer".split(",").map(k=>sqTid("side-question-"+k))+","+"conversation,content,composer".split(",").map(k=>sqTid("subagent-tab-"+k))+`,${SQ_BODY}`;
const SIDE_CONTAINER_SEL=`${STRICT_SIDE_SEL},[data-side-panel-focus-scope="true"]`;
const FLOATING_MAIN_SEL=`${sqTid("aux-pane-floating-composer")},.agy-floating-composer-pill`;
const sqAttr=(el,k)=>gA(el,k)||"",sqQs=(el,s)=>el?.querySelector?.(s)||null,sqQsa=(el,s)=>[...(el?.querySelectorAll?.(s)||[])],sqCl=(el,s)=>el?.closest?.(s)||null;
const sqTrim=v=>(typeof v==="string"?v.trim():""),sqIsStore=v=>typeof v?.getState==="function",asGuid=v=>(GRE.test(v=sqTrim(v))?v:null);
const sqHasCls=(el,c)=>!!(el?.classList?.contains?.(c)||` ${el?.className||""} `.includes(` ${c} `));
const isFloatingMainComposer=n=>{try{return!!(n&&sqCl(n,FLOATING_MAIN_SEL)&&!sqCl(n,STRICT_SIDE_SEL))}catch{return false}};
const isSidePanelNode=n=>{try{return!!n&&!isFloatingMainComposer(n)&&!!sqCl(n,SIDE_CONTAINER_SEL)}catch{return false}};
const viewCid=el=>asGuid(sqAttr(el,SQ_CID)||sqAttr(sqQs(el,`[${SQ_CID}]`),SQ_CID));
const sqVisible=el=>{for(let c=el,i=0;c&&i<16;c=c.parentElement,i++)if(c.isConnected===false||c.hidden||c.inert||c.hasAttribute?.("hidden")||c.hasAttribute?.("inert")||sqAttr(c,"aria-hidden")==="true"||c.style?.display==="none"||c.style?.visibility==="hidden"||sqHasCls(c,"hidden"))return false;return!!el};
const sqCtxOf=(n,w,d)=>[(d||=n?.ownerDocument||w?.document||(typeof document<"u"?document:null)),w||d?.defaultView||(typeof window<"u"?window:G)];
const getFiber=el=>{const r=el&&typeof el==="object"&&el[Object.keys(el).find(k=>/^__react(?:Fiber|Container)\$/.test(k))];return r&&typeof r==="object"?r.current||r.stateNode?.current||r:null};
const fiberStore=f=>{
  for(const k of["memoizedProps","pendingProps"]){const s=f?.[k]?.store||f?.[k]?.value?.store;if(sqIsStore(s))return s}
  for(let c=f?.dependencies?.firstContext,i=0;c&&i<16;c=c.next,i++)if(sqIsStore(c.memoizedValue?.store))return c.memoizedValue.store;
};
const saveSqStore=(win,store,missAt)=>{if(win)try{Object.defineProperty(win,SQ_STORE_KEY,{value:store?{r:typeof WeakRef<"u"?new WeakRef(store):store,t:Date.now()}:{missAt},configurable:true,writable:true})}catch{}};
const layoutCidOf=state=>{
  const layout=state?.multiConvoLayout,focus=layout?.focusedPaneId;
  let first=asGuid(focus);
  for(const q=layout?.rootNode?[layout.rootNode]:[];q.length;){
    const it=q.pop(),cid=asGuid(it?.cascadeId);
    if(cid&&(it.id===focus||cid===focus))return cid;
    first||=cid;
    if(it?.children&&q.length<128)q.push(...it.children);
  }
  return first||null;
};
const getSqStore=(doc,win,hint)=>{
  const now=Date.now(),cache=win?.[SQ_STORE_KEY];
  let store=[win?.__agPrismStoreRef,G?.__agPrismStoreRef,cache].map(r=>r?.r&&(!r.t||now-r.t<15000)?(r.r.deref?.()??r.r):null).find(sqIsStore);
  if(!store&&!(cache?.missAt&&now-cache.missAt<5000)){
    const seen=new WeakSet(),queue=[hint,doc?.getElementById?.("root"),doc?.body].map(getFiber).filter(Boolean);
    for(const f of queue){
      if(seen.has(f))continue;
      seen.add(f);
      if((store=fiberStore(f)))break;
      for(const nx of[f.return,f.child,f.sibling])if(nx&&!seen.has(nx)&&queue.length<400)queue.push(nx);
    }
    saveSqStore(win,store,store?0:now);
  }
  return store||null;
};
const findMainCid=(node,win,doc,stIn,paneSel="[data-tiling-pane]")=>{
  [doc,win]=sqCtxOf(node,win,doc);
  if(!doc&&!win)return null;
  const cvCid=el=>viewCid(el)||asGuid(readReactCid(el));
  let hit;
  if(stIn!==void 0&&(hit=cvCid(sqQs(sqCl(node,paneSel),SQ_CV))))return hit;
  if(stIn===void 0){
    for(const el of[sqCl(node,SQ_CV),sqQs(sqCl(node,paneSel),SQ_CV),doc?.activeElement&&sqCl(doc.activeElement,SQ_CV)]){
      if(el&&!isSidePanelNode(el)&&sqVisible(el)&&(hit=cvCid(el)))return hit;
    }
  }
  const allCvs=doc?sqQsa(doc,SQ_CV).filter(el=>el?.isConnected!==false&&!isSidePanelNode(el)):[];
  if(stIn===void 0){
    const vis=new Set(allCvs.filter(sqVisible).map(cvCid).filter(Boolean));
    if(vis.size===1)return[...vis][0];
  }
  const state=stIn===null?null:(stIn||getSqStore(doc,win,node||allCvs[0])?.getState?.());
  if(state&&typeof state==="object"&&(hit=layoutCidOf(state)))return hit;
  const views=new Set(allCvs.map(cvCid).filter(Boolean));
  return views.size===1?[...views][0]:(views.size<=1?asGuid(extractUrlCid(win)):null);
};
const resolveSideImpl=(node,win,doc)=>{
  if(!node||isFloatingMainComposer(node))return;
  const box=sqCl(node,SIDE_CONTAINER_SEL);
  if(!box)return;
  [doc,win]=sqCtxOf(node,win,doc);
  const body=sqCl(box,SQ_BODY)||box,sqPanel=sqCl(node,SQ_P),anc=sqCl(node,`[${SQ_CID}]`);
  const tabBox=sqCl(node,`${SQ_P},${sqTid("side-question-tab-content")},${sqTid("subagent-tab-content")}`);
  const domVal=el=>el&&sqVisible(el)&&!sqCl(el,SQ_CV)&&asGuid(sqAttr(el,SQ_CID));
  const domCid=(anc&&(anc===body||anc===box||body.contains?.(anc))&&domVal(anc))||(tabBox||sqPanel?sqQsa(tabBox||sqPanel,`[${SQ_CID}]`).map(domVal).find(Boolean):null);
  if(domCid)return domCid;
  let mainCid;
  for(let f=getFiber(sqPanel)||getFiber(tabBox)||getFiber(box),i=0;f&&i<48;f=f.return,i++){
    const dom=f.stateNode?.nodeType===1?f.stateNode:null;
    if(dom&&(dom.matches?.(`${SQ_AUX},${SQ_CV}`)||(dom!==body&&!body.contains?.(dom))))break;
    const st0=fiberStore(f);
    if(st0)saveSqStore(win,st0);
    for(const p of[f.memoizedProps,f.pendingProps]){
      const sq=p?.sideQuestionView||p?.content?.sideQuestionView;
      const hit=asGuid(sq?.cascadeId||p?.subagentId||p?.childConversationId);
      if(hit)return hit;
      const cid=asGuid(p?.cascadeId);
      if(cid){
        const ref=asGuid(p?.parentCascadeId||p?.parentConversationId)||(mainCid??=findMainCid(box,win,doc,null,`[data-tiling-pane],${SQ_AUX}`)||"");
        if(ref&&ref.toLowerCase()!==cid.toLowerCase())return cid;
      }
    }
    if(dom===body)break;
  }
  const strips=sqQsa(sqCl(box,SQ_AUX)||doc,"[data-side-panel-strip]").filter(sqVisible);
  const strip=strips.find(el=>body.parentElement?.contains?.(el))||strips[0];
  if(strip){
    const pickTab=(sel,noTrans)=>{
      for(const el of sqQsa(strip,sel)){
        if(!sqVisible(el)||(noTrans&&sqHasCls(el,"bg-transparent")))continue;
        const tab=sqCl(el,`[${SQ_TAB}],[id^="side_question__"],[id^="side-question__"]`)||sqQs(el,`[${SQ_TAB}]`);
        const id=sqTrim(tab&&strip.contains?.(tab)?sqAttr(tab,SQ_TAB)||sqAttr(tab,"id"):sqAttr(el,"id"));
        if(id)return id;
      }
    };
    const stripCid=asGuid((pickTab('[aria-selected="true"],[data-active="true"],[data-state="active"]')||sqTrim(sqAttr(strip,"data-active-tab-id"))||pickTab(".bg-secondary",true)||"").match(TAB_RE)?.[1]);
    if(stripCid)return stripCid;
  }
  const state=getSqStore(doc,win,box)?.getState?.();
  if(!state||typeof state!=="object")return;
  const slice=state.sidePanelV2||state.sidePanel,curMain=findMainCid(box,win,doc,state,`[data-tiling-pane],${SQ_AUX}`);
  if(slice){
    const panes=slice.conversationPanes||{},open=Object.values(panes).filter(p=>p?.tabs?.length&&p.isOpen!==false);
    const proj=/[?&]project=([^&#]+)/.exec(win?.location?.search||"")?.[1];
    const pane=(curMain&&(panes[curMain]||panes[curMain.toLowerCase()]))||(proj&&slice.newConversationPanes?.[proj])||(open.length===1&&open[0])||slice.homePane||slice;
    const tabs=Array.isArray(pane?.tabs)?pane.tabs:[],actId=sqTrim(pane?.activeTabId);
    const tab=actId?tabs.find(t=>t?.id===actId||t?.tabId===actId):tabs.length===1?tabs[0]:null;
    const ct=tab?.content,sq=ct?.sideQuestionView||tab?.sideQuestionView,type=String(ct?.type||tab?.type||""),tabId=sqTrim(tab?.id||tab?.tabId||actId);
    if(sq||type==="sideQuestionView"||/^side[_-]?question__/i.test(tabId)){
      const sqId=sqTrim(sq?.cascadeId),hit=!/^draft$/i.test(sqId)&&(asGuid(sqId)||asGuid(tabId.match(TAB_RE)?.[1]));
      if(hit)return hit;
      if(/^draft$/i.test(sqId)||/^side[_-]?question__draft$/i.test(tabId))return null;
    }
    if(/subagent/i.test(type+sqAttr(box,"data-testid")))return asGuid(ct?.subagentView?.cascadeId||tab?.subagentId);
  }
  const sqCid=sqTrim(curMain&&state.sideQuestion?.states&&(state.sideQuestion.states[curMain]||state.sideQuestion.states[curMain.toLowerCase()])?.cascadeId);
  return sqCid&&!/^draft$/i.test(sqCid)?asGuid(sqCid):null;
};
const resolveSideCascadeId=(node,win,doc)=>{try{return resolveSideImpl(node,win,doc)||null}catch{return null}};
const resolveMainCascadeId=(node,win,doc)=>{try{return findMainCid(node,win,doc)||null}catch{return null}};
const sideQuestionCid={SIDE_CONTAINER_SEL,STORE_CACHE_KEY:SQ_STORE_KEY,isSidePanelNode,isFloatingMainComposer,resolveSideCascadeId,resolveMainCascadeId};
const resolveHostCid=(h,w,d,nav,ml,q=sideQuestionCid)=>{
  try{
    if(q?.isSidePanelNode?.(h)){const sc=q.resolveSideCascadeId?.(h,w,d)||"";return GRE.test(sc)?sc:null}
    if(q?.isFloatingMainComposer?.(h)){const m=q.resolveMainCascadeId?.(h,w,d)||null;return nav?resolveNavCid(nav,h,w,ml,m,!0)||null:m}
    return nav?(resolveNavCid(nav,h,w,ml)||null):(readDomCid(h)||(!ml?extractUrlCid(w):null));
  }catch{return null}
};

return{SPEED_CARD_ATTR,METRIC_KEYS,LOCALES_TABLE,normalizeLang:nL,localeIndex:lI,warnLevel:brk,getLabels:gL,isSpeedCardEnabled:(c,d)=>!!(c?.telemetrySpeedCard===true||(d||(typeof document!=="undefined"?document:null))?.documentElement?.getAttribute?.(SPEED_CARD_ATTR)==="1"),resolveChipTargetCard:(k,on,s,x)=>(k==="speed"||k==="ttft")&&on&&s?s:x,ensureSpeedCardRows:ensR,syncSpeedCard:syncSC,parseMetrics:pM,resolveEffectiveMetrics:(r,q)=>pM(r)||new Set(q==="both"?["five","week","speed","cache","context"]:["auto","speed","cache","context"]),RMRE,routeKey,extractUrlCid,isLocalEst,tsMs,ctxTs,quotaTs,isValidSnap,normQG,syncQuotaGroups,readReactCid,readDomCid,readCtxState,isCompactDrop,readInputText,hasBusyButton,isRemoteHost,clearNavPend,syncNavPending,resolveNavCid,resolveHostCid,buildEstSnap,recordLastMetrics,mergeCarrySnap,sideQuestionCid,SIDE_CONTAINER_SEL,STORE_CACHE_KEY:SQ_STORE_KEY,isSidePanelNode,isFloatingMainComposer,resolveSideCascadeId,resolveMainCascadeId};
});
