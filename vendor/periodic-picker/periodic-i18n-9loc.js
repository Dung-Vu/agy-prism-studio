// AGY Prism Studio — 3D Periodic Picker Detail Dictionary (UMD, vi + en, sliceable per target locale)
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && typeof module.exports === 'object') module.exports = api;
  if (root && typeof root === 'object') root.__agPeriodicI18n9Loc = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agPeriodicI18n9Loc = api;
  if (typeof window === 'object' && window) window.__agPeriodicI18n9Loc = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var GRP_K = ['nonmetal', 'noble', 'alkali', 'alkaline', 'metalloid', 'halogen', 'post-transition', 'transition', 'lanthanoid', 'actinoid'];
  var EFF_K = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  var AUX_K = ['orchestrator', 'flash', 'claude-opus', 'claude-sonnet', 'gpt-oss', 'blind'];
  var EL_K = ['1', '6', '10', '18', 'fallback'];

  function mkMap(ks, vs) {
    var o = {};
    for (var i = 0; i < ks.length; i += 1) o[ks[i]] = vs[i];
    return o;
  }

  function mkLocale(groups, eff, elTag, elLore, elScenes, auxTag, auxScenes) {
    return {
      groups: mkMap(GRP_K, groups),
      eff: mkMap(EFF_K, eff.split('|')),
      elTag: mkMap(EL_K, elTag),
      elLore: { 1: elLore[0], 6: elLore[1], 10: elLore[2], 18: elLore[3] },
      elScenes: mkMap(EL_K, elScenes.map(function (s) { return s.split('|'); })),
      auxTag: mkMap(AUX_K, auxTag),
      auxScenes: mkMap(AUX_K, auxScenes.map(function (s) { return s.split('|'); })),
    };
  }

  var PACKS = {
    en: mkLocale(
      ['Reactive Nonmetal', 'Noble Gas', 'Alkali Metal', 'Alkaline Earth Metal', 'Metalloid', 'Halogen', 'Post-Transition Metal', 'Transition Metal', 'Lanthanoid Series', 'Actinoid Series'],
      'Off|Minimal|Low|Medium|High|Extra|Max',
      [
        'Group 1 Reactive Nonmetal · Agile High-Throughput Reasoning Core',
        'Group 14 Tetravalent Carbon · Flagship Deep Synthesis & Architecture',
        'Group 18 Noble Gas · Luminous Low-Latency Multimodal & UI Craft',
        'Group 18 Noble Gas · High-Aesthetic Visual QA & Balanced Precision',
        'Google Chemical Element Series · Native Long-Context Core',
      ],
      [
        'Group 1 · Reactive Nonmetal · Agile High-Throughput Reasoning',
        'Group 14 · Tetravalent Carbon Core · Flagship Deep Synthesis',
        'Group 18 · Noble Gas · Luminous Low-Latency Multimodal',
        'Group 18 · Noble Gas · Balanced Precision & Visual Craft',
      ],
      ['Fast Search|512K Shard|Low Latency', 'Reasoning|512K Arch|Code Pro', 'Live Coding|Multimodal|UI Craft', 'Visual QA|512K Audit|Precision', 'Reasoning|Code Gen|512K Ctx'],
      [
        'Dual-Core Latching Mode Switch · Planner Core + 1H Offload',
        'Sub-Second Hyper-Velocity Core · Rapid Codebase Exploration & Triage',
        'Flagship Artisan Reasoning · Deep Code Audit & Nuanced Synthesis',
        'Balanced Agile Coding Core · Rapid UI Engineering & Tool Use',
        'Silver-Mint Logic Matrix · Backend Cross-Verification & Math',
        'Bespoke CNC 2x3 Aux Macro Pad Reserved Anodized Blind Keycap',
      ],
      ['Dual-Core|512K Route|1H Offload', 'Fast Search|Log Triage|Parallel', 'Code Audit|Deep Debug|Craft', 'UI Craft|Fast Build|Tool Use', 'Algorithms|Audit|Logic Check', 'Reserved|Blind Cap|AUX-06']
    ),
    vi: mkLocale(
      ["Phi kim hoạt động","Khí hiếm","Kim loại kiềm","Kim loại kiềm thổ","Á kim","Halogen","Kim loại hậu chuyển tiếp","Kim loại chuyển tiếp","Dãy Lanthanoid","Dãy Actinoid"],
      "Tắt|T.thiểu|Thấp|T.bình|Cao|Rất cao|Tối đa",
      ["Nhóm 1 Phi kim hoạt động · Nhân suy luận nhanh, thông lượng cao","Nhóm 14 Carbon hóa trị 4 · Tổng hợp sâu & kiến trúc chủ lực","Nhóm 18 Khí hiếm · Đa phương thức độ trễ thấp & tinh chỉnh UI","Nhóm 18 Khí hiếm · Kiểm thử thị giác thẩm mỹ & độ chính xác cân bằng","Dòng nguyên tố Google · Nhân context dài nguyên bản"],
      ["Nhóm 1 · Phi kim hoạt động · Suy luận nhanh, thông lượng cao","Nhóm 14 · Nhân Carbon hóa trị 4 · Tổng hợp sâu chủ lực","Nhóm 18 · Khí hiếm · Đa phương thức độ trễ thấp","Nhóm 18 · Khí hiếm · Chính xác cân bằng & tinh tế thị giác"],
      ["Tìm nhanh|512K Đa luồng|Độ trễ thấp","Suy luận|512K Kiến trúc|Code Pro","Code trực tiếp|Đa phương thức|Dựng UI","QA Thị giác|Rà soát 512K|Chính xác","Suy luận|Sinh code|Context 512K"],
      ["Công tắc khóa lõi kép · Lập kế hoạch + chạy nền 1H","Nhân siêu tốc dưới 1 giây · Khám phá codebase & phân loại nhanh","Nhân suy luận đỉnh cao · Kiểm tra code sâu & tổng hợp tinh tế","Nhân lập trình linh hoạt · Dựng UI nhanh & dùng tool hiệu quả","Ma trận logic · Đối chiếu backend chéo & suy luận toán học","Phím trống cụm macro phụ CNC 2x3 · Keycap anod dự phòng"],
      ["Lõi kép|Định tuyến 512K|Chạy nền 1H","Tìm nhanh|Lọc log|Song song","Rà soát code|Debug sâu|Soạn thảo","Dựng UI|Build nhanh|Dùng tool","Thuật toán|Rà soát|Kiểm logic","Dự phòng|Phím trống|AUX-06"]
    ),
  };

  function toZhTwElement(z) {
    return z;
  }

  function getPack(lang) {
    return PACKS[lang] || PACKS.en;
  }

  function sliceRuntimeScript(lang) {
    var target = PACKS[lang] ? lang : 'en';
    if (target === 'en') {
      return '(function(g){var a={PACKS:{},toZhTwElement:function(z){return z;},getPack:function(){return null;}};g.__agPeriodicI18n9Loc=a;if(typeof window<"u")window.__agPeriodicI18n9Loc=a;})(typeof globalThis<"u"?globalThis:window);';
    }
    var p = PACKS[target];
    var flat = [
      GRP_K.map(function (k) { return p.groups[k]; }).join('|'),
      EFF_K.map(function (k) { return p.eff[k]; }).join('|'),
      EL_K.map(function (k) { return p.elTag[k]; }).join('|'),
      [1, 6, 10, 18].map(function (k) { return p.elLore[k]; }).join('|'),
      EL_K.map(function (k) { return p.elScenes[k].join('~'); }).join('|'),
      AUX_K.map(function (k) { return p.auxTag[k]; }).join('|'),
      AUX_K.map(function (k) { return p.auxScenes[k].join('~'); }).join('|'),
    ].join('\n');
    var esc = JSON.stringify(flat).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return (
      '(function(g){var D=' + esc + '.split("\\n"),m=function(k,v){var o={};k.split(",").forEach(function(x,i){o[x]=v[i];});return o;},' +
      'eK="1,6,10,18,fallback",aK="orchestrator,flash,claude-opus,claude-sonnet,gpt-oss,blind",l4=D[3].split("|"),' +
      'P={groups:m("nonmetal,noble,alkali,alkaline,metalloid,halogen,post-transition,transition,lanthanoid,actinoid",D[0].split("|")),' +
      'eff:m("off,minimal,low,medium,high,xhigh,max",D[1].split("|")),elTag:m(eK,D[2].split("|")),elLore:{1:l4[0],6:l4[1],10:l4[2],18:l4[3]},' +
      'elScenes:m(eK,D[4].split("|").map(function(s){return s.split("~");})),auxTag:m(aK,D[5].split("|")),' +
      'auxScenes:m(aK,D[6].split("|").map(function(s){return s.split("~");}))},' +
      'L=' + JSON.stringify(target) + ',O={};O[L]=P;var A={PACKS:O,toZhTwElement:function(z){return z;},getPack:function(l){return O[l]||null;}};' +
      'g.__agPeriodicI18n9Loc=A;if(typeof window<"u")window.__agPeriodicI18n9Loc=A;})(typeof globalThis<"u"?globalThis:window);'
    );
  }

  return Object.freeze({
    PACKS: PACKS,
    toZhTwElement: toZhTwElement,
    getPack: getPack,
    sliceRuntimeScript: sliceRuntimeScript,
  });
});
