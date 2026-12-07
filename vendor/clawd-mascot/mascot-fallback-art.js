// Fallback 16x10 pixel sprite art engine for Mascot Casting Stage (on-demand)
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G) return;

  const decPal = (s, base) => {
    const o = base ? { ...base } : {};
    for (const p of s.split(';')) o[p[0]] = p[1] === 'r' ? p.slice(1) : '#' + p.slice(1);
    return o;
  };
  const SH = decPal('k9c958c;B5b8fb9;rcc4f45;ye8b64a;hrgba(20, 20, 19, 0.22);F9e3324;fc9642a;Ye0a23c;Vfff1dc;A3d8bff;Ed6e8ff;a93c5fd');
  const PALS = {
    clawd: decPal('#d97757;sbf684c;o141413;Od97757;qe8a88e;Qf1cbbb', SH),
    cat: decPal('#947fd6;s735eb5;o141413;ka89fc4;B6a8fd6;O947fd6;qb6a7e6;Qd9cff6', SH),
    dragon: decPal('#d7dfef;s95a1c2;o1e1936;Oc6cce6;qbfbde6;Qe2e1f7;Uedf1fc;Ta3a5d6;X818ab2', SH),
    whale: decPal('#4e6fff;s3450cf;o141413;O4e6fff;q86a2ff;Qc7d6ff;Ue5f0ff;Ta8cbff;X38bdf8', SH),
    cowboy: decPal('#d97757;sbf684c;o141413;H8b5e3c;Ra6744e;hrgba(20, 20, 19, 0.18)'),
    shades: decPal('#e0896b;sc16f53;o141413;G141413;g6d778a;wffffff;hrgba(20, 20, 19, 0.18)'),
    wizard: decPal('#8a74cf;s6a56aa;o141413;M5c4b9e;ye8b64a;bcfe3ee;hrgba(20, 20, 19, 0.18)'),
  };
  const decF = (spec) => {
    const ci = spec.indexOf(':');
    const [ox, oy] = spec.slice(0, ci).split(',').map(Number);
    const rows = [];
    const body = spec.slice(ci + 1);
    if (body) {
      for (const seg of body.split('/')) {
        const st = seg.indexOf('*');
        const rRaw = st >= 0 ? seg.slice(0, st) : seg;
        const n = st >= 0 ? +seg.slice(st + 1) : 1;
        const row = rRaw.replace(/(\d+)(.)/g, (_, cnt, ch) => ch.repeat(+cnt));
        for (let i = 0; i < n; i++) rows.push(row);
      }
    }
    return { ox, oy, rows };
  };
  const decGrp = (raw) => {
    const g = {};
    for (const item of raw.split(';')) {
      const eq = item.indexOf('=');
      g[item.slice(0, eq)] = decF(item.slice(eq + 1));
    }
    return g;
  };
  const C = {
    body: decGrp('stand=2,0:12#*8;squash=1,2:.12s./14#*6;turnL=2,0:11#s*8;turnR=2,0:s11#*8'),
    eyes: decGrp('open=4,2:o6.o*2;half=4,3:o6.o;shut=3,3:oo6.oo;happy=3,2:.o6.o./o.o4.o.o;squint=4,2:o6.o/.o4.o./o6.o'),
    legs: decGrp('stand=2,8:.#.#4.#.#.*2;crouch=2,9:.#.#4.#.#.;tuck=2,8:..#.#..#.#..*2'),
    clawL: decGrp('stub=0,5:##*2;up=0,-2:##*2/#.;open=0,4:##/.#/##'),
    clawR: decGrp('stub=14,5:##*2;up=14,-2:##*2/.#;waveOut=14,-1:.##*2/#..'),
  };
  const K = {
    ears: decGrp('stand=2,-1:#10.#/##8.##;nod=2,0:#10.#/##8.##;loaf=2,2:#10.#/##8.##;airplane=0,0:##12.##/3#10.3#'),
    body: decGrp('stand=2,1:12#*7;loaf=1,4:.12s./14#*5;squash=1,2:.12s./14#*6;turnL=2,1:11#s*7'),
    eyes: decGrp('open=4,3:o6.o*2;half=4,4:o6.o;shut=3,4:oo6.oo;happy=3,3:.o6.o./o.o4.o.o;loafShut=3,6:oo6.oo;loafHalf=4,6:o6.o'),
    paws: decGrp('none=0,0:;cheer=0,2:#14.#*2;up=0,-1:##12.##*2;upR=14,0:##*2'),
    tail: decGrp('up=14,3:.s/.#*2/##;sway=14,3:.#*2/s#/#.;loaf=14,6:.#*2/s#;puff=14,2:.#/##*2/s#/#.'),
  };
  const D = {
    ears: decGrp('stand=1,-1:.T12.T./..XT8.TX..;nod=1,0:.T12.T./..XT8.TX..;airplane=1,-1:T14.T/.XT10.TX.'),
    body: decGrp('stand=2,1:12#*4/3#6U3#/3#6q3#/3#6U3#;squash=1,2:.12s./14#*2/4#6U4#/4#6q4#/4#6U4#;turnL=2,1:11#s*4/##6U3#s/##6q3#s/##6U3#s;turnR=2,1:s11#*4/s3#6U##/s3#6q##/s3#6U##'),
    legs: decGrp('stand=2,8:.##6.##.*2;crouch=2,9:.##6.##.;tuck=2,8:..##4.##..*2'),
    paws: decGrp('none=0,2:X14.X/Xq12.qX/.X12.X.;cheer=0,0:X14.X/Xq12.qX/.XX10.XX.;up=-1,1:XX14.XX/Xqq12.qqX/.XX12.XX.;tuck=1,4:X12.X*2;upR=0,0:14.XX/13.qX/13.X.'),
    tail: decGrp('up=14,4:3.T/..XT/.##./##s.;sway=14,5:3.T/.##T/##s.;curl=14,6:.##T/##s.;puff=14,3:3.T/..#T/.##./##s.'),
  };
  const W = {
    body: decGrp('stand=2,1:.10#./12#*4/##8U##/#10U#/.#8U#./..8T..;squash=1,3:..10s../.12#./14#*2/##10U##/.#10U#./..10T..;loaf=2,4:.10s./12#*2/##8U##/#10U#/.10T.;turnL=2,1:.9#s./11#s*4/#8U##s/10U#s/.8U#s./..8T..'),
    paws: decGrp('none=0,6:.s/ss;flap=0,5:ss/.s;cheer=0,4:ss12.ss/.s12.s.;up=0,2:ss12.ss/.s12.s.;tuck=1,7:s;upR=14,4:ss/.s'),
    tail: decGrp('up=13,1:..#..#/..4#/3.##./..3#./.3#../##s3.;sway=13,2:3.#..#/..4#./..3#../.3#3./##s4.;loaf=13,5:..#.#./.3#../##s3.;puff=13,0:..#..#/..4#/..3#./.3#../3#3./##s3.'),
  };
  const FX = decGrp(
    'dragonFlame0=14,4:.f./YVf/.f.;dragonFlame1=14,3:..fF./.YVfF/VYYfF/.fF..;dragonFlame2=14,3:3.fF./.fYVfF/VYYfF./..fF..;' +
    'whaleSpout0=5,-3:.B..B./..AA../..BA../..AA..;whaleSpout1=4,-5:.B4.B./B.A..A.B/..AB.BA./3.AA3./3.BA3./3.AA3.;whaleSpout2=3,-5:..B4.B../.A6.A./B3.BB3.B/4.AA4./.B..BA..B./4.AA4.;' +
    'z1=10,-6:4k/..k./.k../4k;z2=12,-9:3k/.k./3k;spark=5,-8:..y..*2/5y/..y..*2;heart=5,-7:.r.r./5r/.3r./..r..;' +
    'fireSpark0=5,-8:..Y../f3.V/..f..;fireSpark1=5,-9:.V..f/..Y../f4.;fireSpark2=5,-8:f..Y./4.V/.f3.'
  );
  const MINIS = decGrp(
    'cowboy=0,-2:5.6H5./3.10H3./..12R../..12#../..##o6#o##../16#/..12#../3.#.#4.#.#3.;' +
    'cowboyT=0,-2:4.6H6./..10H4./.12R3./..12#../..##o6#o##../16#/..12#../..#..#4.#..#..;' +
    'shades=0,0:..12#../..4Gg##g4G../..12G../16#/..12#../3.#.#4.#.#3.;' +
    'shadesT=0,0:..12#../..GwGGw##GwGGw../..12G../16#/..12#../3.#.#4.#.#3.;' +
    'wizard=0,-3:7.MM7./6.MyMM6./5.6M5./..12M../..12#../..##o6#o##../16#/..12#../3.#.#4.#.#3.;' +
    'wizardT=0,-3:5.y10./4.yMyMM7./5.6M5./..12M../..12#../..##o6#o##../16#/..12#y./3.#.#4.#.#.y.'
  );
  const drawLayers = (ctx, oxGrid, oyGrid, pxSize, pal, layers) => {
    for (const l of layers) {
      if (!l || !l.rows) continue;
      for (let r = 0; r < l.rows.length; r++) {
        const row = l.rows[r];
        for (let c = 0; c < row.length; c++) {
          const ch = row[c];
          if (ch === '.' || ch === ' ') continue;
          const col = pal[ch];
          if (!col) continue;
          ctx.fillStyle = col;
          ctx.fillRect((oxGrid + l.ox + c) * pxSize, (oyGrid + l.oy + r) * pxSize, pxSize, pxSize);
        }
      }
    }
  };
  const FALLBACK_MASCOT_ART = {
    source: 'ch9-fallback',
    PALETTES: PALS,
    drawMainActor(ctx, kind, poseKey, tickIdx, oxGrid, oyGrid, pxSize, opts = {}) {
      if (!ctx) return 0;
      const pal = PALS[kind] || PALS.clawd;
      const m = tickIdx % 2;
      const t3 = tickIdx % 3;
      const layers = [];
      const sym = opts.sym && FX[opts.sym] ? FX[opts.sym] : null;
      if (kind === 'clawd') {
        if (poseKey === 'sleep') layers.push(C.legs.tuck, C.body.squash, C.eyes.shut, C.clawL.stub, C.clawR.stub);
        else if (poseKey === 'tilt') layers.push(C.legs.stand, C.body.turnL, C.eyes.half, C.clawL.stub, C.clawR.stub);
        else if (poseKey === 'happy') layers.push(m ? C.legs.crouch : C.legs.stand, m ? C.body.squash : C.body.stand, C.eyes.happy, C.clawL.up, C.clawR.up);
        else if (poseKey === 'wave') layers.push(C.legs.stand, C.body.stand, C.eyes.happy, C.clawL.stub, m ? C.clawR.waveOut : C.clawR.up);
        else layers.push(opts.breath ? C.legs.crouch : C.legs.stand, C.body.stand, opts.blink ? C.eyes.half : C.eyes.open, C.clawL.stub, C.clawR.stub);
      } else if (kind === 'cat') {
        if (poseKey === 'sleep') layers.push(K.tail.loaf, K.body.loaf, K.ears.loaf, K.eyes.loafShut);
        else if (poseKey === 'tilt') layers.push(K.tail.up, C.legs.stand, K.body.turnL, K.ears.nod, K.eyes.half);
        else if (poseKey === 'happy') layers.push(m ? K.tail.puff : K.tail.up, C.legs.stand, K.body.stand, m ? K.ears.nod : K.ears.stand, K.eyes.happy, K.paws.cheer);
        else if (poseKey === 'wave') layers.push(K.tail.up, C.legs.stand, K.body.stand, K.ears.nod, K.eyes.happy, m ? K.paws.upR : K.paws.none);
        else layers.push(m ? K.tail.sway : K.tail.up, C.legs.stand, K.body.stand, K.ears.stand, opts.blink ? K.eyes.half : K.eyes.open);
      } else if (kind === 'dragon') {
        if (poseKey === 'sleep') layers.push(D.tail.curl, D.legs.tuck, D.body.squash, D.ears.nod, K.eyes.shut, D.paws.tuck);
        else if (poseKey === 'tilt') layers.push(D.tail.up, D.legs.stand, D.body.turnL, D.ears.nod, K.eyes.half, D.paws.none);
        else if (poseKey === 'dragonFlame') layers.push(D.tail.puff, D.legs.stand, D.body.turnR, D.ears.airplane, K.eyes.happy, m ? D.paws.up : D.paws.cheer, FX['dragonFlame' + t3], FX['fireSpark' + t3]);
        else if (poseKey === 'happy') layers.push(m ? D.tail.puff : D.tail.up, D.legs.stand, D.body.stand, m ? D.ears.nod : D.ears.stand, K.eyes.happy, m ? D.paws.up : D.paws.cheer);
        else if (poseKey === 'wave') layers.push(D.tail.up, D.legs.stand, D.body.stand, D.ears.nod, K.eyes.happy, m ? D.paws.upR : D.paws.none);
        else layers.push(m ? D.tail.sway : D.tail.up, D.legs.stand, D.body.stand, D.ears.stand, opts.blink ? K.eyes.half : K.eyes.open, D.paws.none);
      } else {
        if (poseKey === 'sleep') layers.push(W.tail.loaf, W.body.loaf, { ...K.eyes.loafShut, oy: 5 }, W.paws.tuck);
        else if (poseKey === 'tilt') layers.push(W.tail.up, W.body.turnL, K.eyes.half, W.paws.flap);
        else if (poseKey === 'whaleSpout') layers.push(W.tail.puff, m ? W.body.squash : W.body.stand, K.eyes.happy, m ? W.paws.cheer : W.paws.up, FX['whaleSpout' + t3]);
        else if (poseKey === 'happy') layers.push(m ? W.tail.puff : W.tail.up, W.body.stand, K.eyes.happy, W.paws.cheer, FX['whaleSpout' + (m ? 1 : 0)]);
        else if (poseKey === 'wave') layers.push(W.tail.up, W.body.stand, K.eyes.happy, m ? W.paws.upR : W.paws.flap);
        else layers.push(m ? W.tail.sway : W.tail.up, W.body.stand, opts.blink ? K.eyes.half : K.eyes.open, m ? W.paws.flap : W.paws.none);
      }
      if (sym) layers.push(sym);
      drawLayers(ctx, oxGrid, oyGrid, pxSize, pal, layers);
      return layers.length;
    },
    drawMiniCrab(ctx, id, frameKey, oxGrid, oyGrid, pxSize) {
      if (!ctx) return 0;
      const pal = PALS[id] || PALS.cowboy;
      const spr = frameKey === 'trick' ? MINIS[id + 'T'] || MINIS[id] : MINIS[id];
      if (!spr) return 0;
      drawLayers(ctx, oxGrid, oyGrid, pxSize, pal, [spr]);
      return 1;
    },
  };

  G.__agPrismMascotFallbackArt = FALLBACK_MASCOT_ART;
  if (typeof window !== 'undefined' && window !== G) window.__agPrismMascotFallbackArt = FALLBACK_MASCOT_ART;
  if (typeof module === 'object' && module.exports) module.exports = FALLBACK_MASCOT_ART;
})(typeof globalThis !== 'undefined' ? globalThis : window);
