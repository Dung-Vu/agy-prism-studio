// Antigravity v2.43.0-2.43.1 & UX CSS regression tests (#522, #513/#514, 553f8f13, d305128c, #507)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cssFlatten = require(path.join(ROOT, 'src', 'compiler', 'css-flatten.cjs'));
const cssPack = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));

const STYLE_PATH = path.join(ROOT, 'style.css');
const rawCss = fs.readFileSync(STYLE_PATH, 'utf8');
const flatCss = cssPack.minifyCss(cssFlatten.flattenNestedCss(cssPack.minifyCss(rawCss)));

function parseTopLevelRules(cssText) {
  const rules = [];
  let i = 0;
  const n = cssText.length;
  while (i < n) {
    while (i < n && /\s/.test(cssText[i])) i++;
    if (i >= n) break;
    const start = i;
    let brace = -1;
    let inStr = '';
    while (i < n) {
      const ch = cssText[i];
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === inStr) inStr = '';
      } else if (ch === '"' || ch === "'") {
        inStr = ch;
      } else if (ch === '{') {
        brace = i;
        break;
      } else if (ch === ';') {
        i++;
        break;
      }
      i++;
    }
    if (brace < 0) continue;
    const selector = cssText.slice(start, brace).trim();
    let depth = 1;
    i = brace + 1;
    inStr = '';
    while (i < n && depth > 0) {
      const ch = cssText[i];
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === inStr) inStr = '';
      } else if (ch === '"' || ch === "'") {
        inStr = ch;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
      }
      i++;
    }
    const body = cssText.slice(brace + 1, i - 1).trim();
    if (!selector.startsWith('@')) rules.push({ selector, body });
  }
  return rules;
}

const flatRules = parseTopLevelRules(flatCss);

test('#522: Maximized side-panel tabs stay clickable without disabling the titlebar drag spacer', () => {
  const header = '[data-main-content-header]';
  const reset = flatRules.find((r) => r.selector.startsWith('html[data-ag-cs-style] [data-split-overlaid="true"] :is('));
  assert.equal(
    reset?.selector,
    'html[data-ag-cs-style] [data-split-overlaid="true"] :is(' +
      `${header},${header}>div,${header} [style*="app-region: drag" i],${header} [style*="app-region:drag" i])`
  );
  assert.equal(reset.body, '-webkit-app-region:none!important;app-region:none!important');

  const tabs = flatRules.find((r) => r.selector.includes('.agy-aux-tab') && r.body.includes('app-region:no-drag'));
  assert.equal(
    tabs?.selector,
    'html[data-ag-cs-style] :is(.agy-aux-tab,[data-testid="side-panel-tab-strip-scroller"],' +
      '[data-testid="side-panel-custom-extra-header"],[data-testid="side-panel-custom-trailing-tabs"])'
  );
  assert.equal(tabs.body, '-webkit-app-region:no-drag!important;app-region:no-drag!important');
});

test('2.43.1 Holiday Hat CSS: motion="subtle" exempts [data-testid="holiday-hat-button"] and keeps agent-input-box unclipped', () => {
  const subtleIdx = rawCss.indexOf('&[data-ag-cs-motion="subtle"]{');
  assert.ok(subtleIdx > 0, 'style.css must define &[data-ag-cs-motion="subtle"]');
  const subtleSlice = rawCss.slice(subtleIdx, rawCss.indexOf('\n}\n', subtleIdx));

  assert.ok(
    subtleSlice.includes('button:not([data-testid="holiday-hat-button"])'),
    'motion="subtle" transition-property rule must exempt [data-testid="holiday-hat-button"]'
  );
  assert.ok(
    subtleSlice.includes('button:not(.agy-scroll-bottom,[data-testid="holiday-hat-button"])') &&
      subtleSlice.includes(':is(:hover,:active){transform:none!important}'),
    'motion="subtle" :hover/:active transform:none!important must exempt [data-testid="holiday-hat-button"]'
  );
  assert.ok(
    flatCss.includes('[data-ag-cs-motion="subtle"] :is(button:not(.agy-scroll-bottom,[data-testid="holiday-hat-button"]),[role="button"]:not(.ag-v2-mascot-actor):not([data-no-press-spring="1"])):is(:hover,:active){transform:none!important}'),
    'Flattened subtle motion rule must retain [data-testid="holiday-hat-button"] exemption'
  );

  for (const r of flatRules) {
    const targetsOuterBox = r.selector
      .split(',')
      .some((s) => /\[data-testid="agent-input-box"\](?::[a-z-]+|\([^)]*\))*$|#antigravity\\\.agentSidePanelInputBox(?::[a-z-]+|\([^)]*\))*$/.test(s.trim()));
    if (targetsOuterBox) {
      assert.equal(
        /overflow(?:-[xy])?\s*:\s*hidden/i.test(r.body),
        false,
        `Composer outer container must not apply overflow:hidden: ${r.selector}{${r.body}}`
      );
    }
  }
  assert.ok(
    flatCss.includes('#antigravity\\.agentSidePanelInputBox{') && flatCss.includes('overflow:visible!important'),
    '#antigravity.agentSidePanelInputBox must preserve overflow:visible!important'
  );
});

test('style.css hygiene, #507 comp-overflow pins, dead-selector retirement, and local project-header-machine preservation', () => {
  const rawBuf = fs.readFileSync(STYLE_PATH);
  assert.equal(rawBuf.length >= 3 && rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf, false, '0 BOM');
  assert.equal(rawBuf.includes(0x0d), false, 'LF only');
  assert.equal(/[^\x00-\x7F]/.test(rawCss), false, 'style.css must be 100% ASCII');
  assert.equal(/:has\(/.test(rawCss), false, 'style.css must have 0 :has(');

  // Local custom rule hiding machine suffix in project header stays intact
  assert.ok(
    rawCss.includes('& [data-testid="project-header-machine"]{display:none!important}'),
    'Local [data-testid="project-header-machine"] hide rule must be preserved'
  );

  // Dead selectors retired cleanly (#522, #513/#514, d305128c)
  assert.equal(rawCss.includes('#ag-cs-settings-sec [role="group"]:not([data-ui-kind="switch"])'), false);
  assert.equal(rawCss.includes('[data-testid="live-docked"]'), false);
  assert.equal(rawCss.includes('.agy-live-dock-slot'), false);
  assert.equal(rawCss.includes('overview-panel-row-review-detail'), false);

  // #507 / 2de8a56d conversation-view & comp-overflow rules present in flattened CSS
  assert.match(
    flatCss,
    /html\[data-ag-cs-style\] \[data-testid="conversation-view"\]\{[^}]*overflow:hidden!important;overscroll-behavior:none!important/
  );
  assert.match(flatCss, /\[data-tiling-pane="top"\]\{[^}]*overflow:hidden!important/);
  assert.match(
    flatCss,
    /\[data-testid="conversation-view"\]>div\.self-stretch\.min-h-0\{[^}]*flex:1 1 0%!important;min-height:0!important;overflow:hidden!important/
  );
  assert.match(
    flatCss,
    /\[data-ag-cs-comp-overflow="1"\]\{max-height:min\(58vh,calc\(100% - 96px\)\)!important;overflow-y:auto!important;overscroll-behavior-y:contain!important\}/
  );
});
