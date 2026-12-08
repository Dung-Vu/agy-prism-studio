// Optional Independent Speed Card (#speed-card) & Bottom-Bar Metrics Helper (Channel 13)
(function(R,F){const A=F(R);if(R)R.__agCsTelemetrySpeedCard=A;if(typeof window!=="undefined"&&window&&window!==R)window.__agCsTelemetrySpeedCard=A;if(typeof module==="object"&&module.exports)module.exports=A})(typeof globalThis!=="undefined"?globalThis:typeof window!=="undefined"?window:this,function(G){"use strict";
const SPEED_CARD_ATTR="data-ag-cs-telemetry-speed-card",METRIC_KEYS=Object.freeze(["auto","five","week","speed","ttft","cache","tokens","context"]),MS=new Set(METRIC_KEYS),EX=[["winTps","speed-win-tps"],["sessTps","speed-sess-tps"],["cacheHit","speed-cache"]];
const LOCALES_TABLE=Object.freeze(Object.fromEntries([["vi","Tốc độ xử lý|Độ trễ đầu (TTFT)|Tốc độ mới nhất|Cửa sổ 5 bước|Tốc độ phiên|Tỷ lệ Cache"],["en","Throughput|TTFT|Latest Rate|5-Step Window|Session TPS|Cache Hit"]].map(([l,r])=>{const[speedHeading,ttft,latestRate,winTps,sessTps,cacheHit]=r.split("|");return[l,Object.freeze({speedHeading,ttft,latestRate,winTps,sessTps,cacheHit})]})));
const iN=v=>typeof v==="number"&&Number.isFinite(v),st=(e,v)=>{const s=""+v;if(e&&e.textContent!==s)e.textContent=s},tq=(n,t)=>String(n?.tagName||"").toUpperCase()===t;
const fI=(r,id)=>!r||!id?null:r.getElementById?.(id)||r.querySelector?.("#"+id)||[...(r.children||r.childNodes||[])].reduce((a,c)=>a||(c?.nodeType===1&&(c.id===id||c.getAttribute?.("id")===id)?c:c?.nodeType===1?fI(c,id):null),null);
const fD=(dl,dd,k)=>dl?.querySelector?.(`dt[data-sc-i18n="${k}"]`)||(tq(dd?.previousElementSibling,"DT")?dd.previousElementSibling:null)||(()=>{const ks=dl?.children||dl?.childNodes||[];for(let i=1;i<ks.length;i++)if(ks[i]===dd&&tq(ks[i-1],"DT"))return ks[i-1];return null})();
const nL=(r,w)=>{let s=(""+(r||"")).trim().toLowerCase().replace(/_/g,"-");if(!s||s==="auto")s=(""+((w||G)?.navigator?.languages?.[0]||(w||G)?.navigator?.language||"")).trim().toLowerCase().replace(/_/g,"-");return/^(?:vi(?:$|-)|vietnamese$|ti[eế]ng[- ]?vi[eệ]t$)/.test(s)?"vi":"en"};
const gL=(x,w)=>x&&typeof x==="object"?{...(LOCALES_TABLE[nL(x.lang||x.language,w)]||LOCALES_TABLE.en),...x}:LOCALES_TABLE[nL(x,w)]||LOCALES_TABLE.en;
function ensR(doc,sc,lb){
  if(!doc||!sc)return null;
  const t=gL(lb),dl=sc.querySelector?.("dl")||[...(sc.children||sc.childNodes||[])].find(n=>tq(n,"DL"))||sc.appendChild(doc.createElement("dl"));
  const ttft=fI(sc,"ttft"),latestRate=fI(sc,"latest-rate"),rows={ttft,latestRate};
  t.ttft&&st(fD(dl,ttft,"ttft"),t.ttft);t.latestRate&&st(fD(dl,latestRate,"latestRate"),t.latestRate);
  for(const[k,id]of EX){let dd=fI(sc,id),dt=dd?fD(dl,dd,k):null;if(!dd){dt=doc.createElement("dt");dt.setAttribute("data-sc-i18n",k);st(dt,t[k]);dd=doc.createElement("dd");dd.setAttribute("id",id);dd.id=id;st(dd,"—");dl.appendChild(dt);dl.appendChild(dd)}else dt&&t[k]&&(dt.setAttribute("data-sc-i18n",k),st(dt,t[k]));rows[k]=dd}
  return{dl,rows};
}
const brk=r=>!r?0:r===2||r==="2"||/^(?:critical|severe|high)$/.test(r)?2:r===1||r==="1"||r===!0||/^(?:warn|warning|mild)$/.test(r)?1:typeof r==="object"?(r.broken===!1||r.level===0?0:(r.level===2||/^(?:critical|severe)$/.test(r.severity)||r.severe===!0||(iN(r.drop)&&r.drop>=.35))?2:1):0;
function syncSC(sr,sn,lb,h){
  if(!sr)return null;
  const sc=fI(sr,"speed-card"),doc=h?.doc||sc?.ownerDocument||sr.ownerDocument||(typeof document!=="undefined"?document:null);
  doc&&sc&&ensR(doc,sc,lb);
  const sp=sn?.speed&&typeof sn.speed==="object"?sn.speed:{},fn=k=>typeof h?.[k]==="function"&&h[k],fS=fn("fmtSec")||(v=>`${v.toFixed(2)}s`),fT=fn("fmtTps")||(v=>`${v.toFixed(1)} tok/s`),fP=fn("fmtPct")||(v=>`${(v>1&&v<=100?v:v*100).toFixed(1)}%`);
  const wT=sp.windowTps??sp.tps,sT=sp.sessionTps,lT=sp.latestTps,tf=iN(sp.ttftSeconds)&&sp.ttftSeconds>=0?sp.ttftSeconds:null,co=sp.cache&&typeof sp.cache==="object"?sp.cache:null,hr=co?.latestHitRate??co?.hitRate??sp.cacheHitRate;
  const sf=(id,v)=>{const e=fI(sc||sr,id);e&&st(e,v);return e};
  sf("ttft",tf!=null?fS(tf):"—");sf("latest-rate",iN(lT)&&lT>0?fT(lT):"—");sf("speed-win-tps",iN(wT)&&wT>0?fT(wT):"—");sf("speed-sess-tps",iN(sT)&&sT>0?fT(sT):"—");
  const ce=sf("speed-cache",iN(hr)&&hr>=0?fP(hr):"—");if(ce){const w=brk(co?.latestBreak??sp.cacheBreak);w===1||w===2?ce.setAttribute?.("data-warn",w):ce.removeAttribute?.("data-warn")}
  return{sCard:sc,ttftSec:tf,latestTps:iN(lT)?lT:null,winTps:iN(wT)?wT:null,sessTps:iN(sT)?sT:null,hitRate:iN(hr)?hr:null};
}
const pM=r=>{if(r==null)return null;const ps=typeof r==="string"?(r.trim()?r.split(","):null):Array.isArray(r)?r:r instanceof Set?[...r]:null;if(!ps)return null;const o=new Set();for(const x of ps){const k=(""+(x||"")).trim().toLowerCase();MS.has(k)&&o.add(k)}return o.size?o:null};
const GRE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RMRE=/^(?:ssh|remote|wsl|dev-container):/i,RMTI=/\[(?:SSH|WSL|Dev Container|Tunnel|Codespaces)(?::|\]|\s)/i;
const isLocalEst=(s)=>!!(s&&(s.connection==="local-estimate"||s.source==="local-estimate"));
const tsMs=(v,fb=NaN)=>{if(iN(v))return v;const t=Date.parse(v||"");return iN(t)?t:fb};
const ctxTs=(s)=>tsMs(s?.speed?.context?.sampledAt);
const quotaTs=(s)=>tsMs(s?.quotaUpdatedAt,0);
function isValidSnap(cid,snap,prev){
  if(!snap||typeof snap!=="object")return false;
  const rid=snap?.speed?.conversationId;
  if(rid&&rid!==cid)return false;
  if(prev&&typeof prev==="object"){
    const sE=isLocalEst(snap),pE=isLocalEst(prev);
    if(sE!==pE)return!sE;
  }
  return!(snap?.speed&&(ctxTs(snap)||0)<(ctxTs(prev)||0));
}
function syncQuotaGroups(s,box,fr=false){
  if(!s||typeof s!=="object"||isLocalEst(s))return s;
  const qc=s.quotaContext||"";
  if(qc&&box.q&&box.q.qc&&box.q.qc!==qc)box.q=null;
  const hasG=Array.isArray(s.groups)&&s.groups.length>0,qt=quotaTs(s),cur=box.q;
  const mQ=()=>s.groups!==box.q.gs||s.quotaUpdatedAt!==box.q.iso?{...s,groups:box.q.gs,...(box.q.iso?{quotaUpdatedAt:box.q.iso}:{})}:s;
  if(hasG){
    if(!cur||(qc&&!cur.qc))box.q={qc,qt,iso:s.quotaUpdatedAt||null,gs:s.groups};
    else if(qt>0?(cur.qt<=0||qt>=cur.qt):(!(cur.qt>0&&cur.gs?.length)&&fr))box.q={qc:qc||cur.qc,qt:qt>0?qt:0,iso:qt>0?s.quotaUpdatedAt:null,gs:s.groups};
    else if(qt>0||(cur.qt>0&&cur.gs?.length))return mQ();
  }else if(cur&&(!qc||!cur.qc||qc===cur.qc))return mQ();
  return s;
}
function readReactCid(n){
  for(let c=n,i=0;c&&i<4;c=c.parentElement,i++){
    for(const k in c){
      if(k[0]==="_"&&k.startsWith("__react")&&c[k]?.return){
        for(let f=c[k],s=0;f&&s<24;f=f.return,s++){
          const p=f.memoizedProps,v=p?.cascadeId||p?.conversationId||p?.activeConversationId;
          if(typeof v==="string"&&GRE.test(v))return v;
        }
      }
    }
  }
  return null;
}
function readDomCid(n,cidAttr='data-cascade-id',cvSel='[data-testid="conversation-view"]'){
  const gA=(e,k)=>e?.getAttribute?.(k),cidS=`[${cidAttr}]`,c=gA(n?.closest?.(cidS),cidAttr);
  if(c&&GRE.test(c))return c;
  const cv=n?.closest?.(cvSel),cc=gA(cv,cidAttr)||gA(cv?.querySelector?.(cidS),cidAttr);
  return cc&&GRE.test(cc)?cc:readReactCid(cv||n);
}
const readCtxState=(x)=>x?{u:iN(x.usedTokens)?x.usedTokens:null,f:iN(x.usedFraction)?x.usedFraction:null,c:!!(x.compacted||x.estimatedAfterCompaction)}:null;
const isCompactDrop=(b,s)=>{const x=s?.speed?.context,q=x&&!isLocalEst(s)?readCtxState(x):null;return!!(q&&((q.c&&(!b||!b.c||(q.u!==null&&b.u!==null&&q.u<b.u*.85)))||(b&&b.u>0&&q.u!==null&&q.u<b.u*.72)||(b&&b.f>.15&&q.f!==null&&q.f<b.f-.12)))};
const readInputText=(n,ibSel='[data-testid="agent-input-box"]')=>{const b=n?.closest?.(ibSel),ed=(b&&b.querySelector?.('[contenteditable="true"],textarea,input'))||n;return String(ed?.value??ed?.innerText??ed?.textContent??"").replace(/\u200B/g,"").trim()};
const hasBusyButton=(d,sel)=>{const e=d?.querySelector?.(sel);return!!(e&&e.hidden!==true&&e.style?.display!=="none")};
const isRemoteHost=(w,d,lm,lastSnap)=>{
  if(lm?.remote||w?.__agPrismRemoteAuthority||RMRE.test(d?.documentElement?.getAttribute?.("data-ag-prism-scope")||"")||RMRE.test(lastSnap?.scopeKey||""))return true;
  const href=String((w?.location?.href||"")+(w?.location?.search||""));
  return/(?:remoteAuthority|ssh-remote|vscode-remote|dev-container)/i.test(href)||RMTI.test(String(d?.title||""));
};
const URE=/\/c\/([0-9a-f-]{36})/i;
const routeKey=(w)=>{const l=w?.location;return l?`${l.href||""}|${l.pathname||""}|${l.hash||""}`:""};
const extractUrlCid=(w)=>{const l=w?.location,m=(typeof l?.pathname==="string"&&l.pathname.match(URE))||(typeof l?.href==="string"&&l.href.match(URE));return m?m[1]:null};
const clearNavPend=(nv)=>{nv.pNC=null;nv.pNE=0;nv.pNA=0;nv.pNS.clear()};
function syncNavPending(nv,w,lvI,doc,ml){
  const cH=routeKey(w),uC=cH!==nv.lHr,cU=extractUrlCid(w)||"",uU=!!(cU&&cU!==nv.lUC);
  if(uC)nv.lHr=cH;
  if(ml){if(nv.pNC)clearNavPend(nv);if(cU)nv.lUC=cU;return{uC,cU,uU:false}}
  if(uU){
    nv.pNS.clear();
    if(nv.lUC)nv.pNS.add(nv.lUC);
    for(const it of lvI){nv.pNS.add(readDomCid(it.host));if(it.cid)nv.pNS.add(it.cid)}
    if(doc){const cs=typeof doc.querySelectorAll==="function"?Array.from(doc.querySelectorAll("[data-cascade-id]")):[];if(!cs.length&&typeof doc.querySelector==="function"){const o=doc.querySelector("[data-cascade-id]");if(o)cs.push(o)}for(const el of cs)nv.pNS.add(el.getAttribute?.("data-cascade-id"))}
    nv.pNS.delete(null);nv.pNS.delete("");nv.pNS.delete(cU);
    nv.nEp++;nv.pNC=cU;nv.pNE=nv.nEp;nv.pNA=Date.now();nv.lUC=cU;
  }else if(uC&&!cU){if(nv.pNC||nv.lUC){nv.nEp++;clearNavPend(nv)}nv.lUC=""}
  if(nv.pNC&&(!cU||cU===nv.pNC)&&(lvI.some((it)=>readDomCid(it.host)===nv.pNC)||Date.now()-nv.pNA>4500))clearNavPend(nv);
  return{uC,cU,uU};
}
function resolveNavCid(nv,n,w,ml){
  try{
    const c=readDomCid(n),u=ml?null:(extractUrlCid(w)||null);
    if(!ml&&nv.pNC&&nv.pNE===nv.nEp&&(!u||u===nv.pNC)){
      if(c===nv.pNC){clearNavPend(nv);return c}
      if(Date.now()-nv.pNA<=4500&&(!c||nv.pNS.has(c)||!nv.pNS.size))return nv.pNC;
    }
    return c||u||null;
  }catch{return null}
}
const buildEstSnap=(model,usedTokens,nw)=>({connection:"local-estimate",speed:{model,tps:null,latestTps:null,ttftSeconds:null,rounds:0,cacheHitRate:null,totalTokens:usedTokens,context:{model,usedTokens,maxTokens:null,usedFraction:null,sampledAt:nw}},groups:[]});
function recordLastMetrics(lm,qBox,cid,sn,inc,sig,tr){
  if(!sn||typeof sn!=="object"||isLocalEst(sn))return null;
  sn=syncQuotaGroups(sn,qBox,true);
  const tr0=tr||sn.transport||(sn.connection==="renderer-proxy"?"renderer-proxy":"");
  const px=tr0==="renderer-proxy"?true:(sn.connection==="live"&&!tr0?false:null);
  const ck=cid||"",wasRm=!!lm.remote;
  if(RMRE.test(sn.scopeKey||""))lm.remote=true;
  lm.delete(ck);lm.set(ck,{at:Date.now(),snap:sn,inc:!!inc,sig:typeof sig==="string"?sig:(typeof sn.sig==="string"?sn.sig:""),tr:tr0});
  if(lm.size>16)lm.delete(lm.keys().next().value);
  return{px,resched:!wasRm&&lm.remote};
}
function mergeCarrySnap(sy,pv,ctx,qBox){
  const same=pv?.quotaContext===ctx,ks=same&&!sy.speed&&pv?.speed,kc=same&&!sy.conversations?.length&&pv?.conversations?.length;
  return syncQuotaGroups(ks||kc?{...sy,...(ks?{speed:pv.speed}:{}),...(kc?{conversations:pv.conversations}:{})}:sy,qBox,true);
}
return{SPEED_CARD_ATTR,METRIC_KEYS,LOCALES_TABLE,normalizeLang:nL,getLabels:gL,isSpeedCardEnabled:(c,d)=>!!(c?.telemetrySpeedCard===true||(d||(typeof document!=="undefined"?document:null))?.documentElement?.getAttribute?.(SPEED_CARD_ATTR)==="1"),resolveChipTargetCard:(k,on,s,x)=>(k==="speed"||k==="ttft")&&on&&s?s:x,ensureSpeedCardRows:ensR,syncSpeedCard:syncSC,parseMetrics:pM,resolveEffectiveMetrics:(r,q)=>pM(r)||new Set(q==="both"?["five","week","speed","cache","context"]:["auto","speed","cache","context"]),RMRE,routeKey,extractUrlCid,isLocalEst,tsMs,ctxTs,quotaTs,isValidSnap,syncQuotaGroups,readReactCid,readDomCid,readCtxState,isCompactDrop,readInputText,hasBusyButton,isRemoteHost,clearNavPend,syncNavPending,resolveNavCid,buildEstSnap,recordLastMetrics,mergeCarrySnap};
});
