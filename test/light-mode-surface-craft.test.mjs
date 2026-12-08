// Regression tests for light-mode surface craft (92e6f8f) and inline-code inset shadow (879c331)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('style.css preserves light-mode crystal surface craft, inline-code inset shadow, 100% ASCII, and 0 :has(', () => {
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.equal(/[^\x00-\x7F]/.test(css), false, 'style.css must stay 100% ASCII');
  assert.equal(css.includes(':has('), false, 'style.css must contain 0 :has(');
  assert.ok(
    css.includes(':not(pre)>code{background:color-mix(in srgb,var(--foreground) 6.5%,#0000)!important;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--foreground) 11%,#0000)!important;border-radius:5px!important;color:var(--foreground)!important}'),
    'light-mode inline code must use non-shifting inset box-shadow instead of layout-shifting border/padding'
  );
  assert.ok(
    css.includes('[data-testid="model-selector-panel"] :is([role="menuitem"],[data-ces-orch-row="1"])[data-ces-model-selected="true"]'),
    'light-mode model selector must tint selected row cleanly'
  );
  assert.ok(
    css.includes('.agy-composer-footer>div:nth-child(1)>button[aria-haspopup="menu"]'),
    'light-mode composer footer menu trigger must have crisp elevated pill craft'
  );
});
