import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const i18nSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'context-menu', 'context-menu-i18n.js'), 'utf8');
const shareSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'context-menu', 'context-menu-share-card.js'), 'utf8');

function loadModuleInVm(extra = {}) {
  const sandbox = {
    window: null,
    globalThis: null,
    document: extra.document || null,
    Set,
    Map,
    Object,
    Array,
    Number,
    String,
    Math,
    Int32Array,
    URL,
    Blob,
    setTimeout,
    ...extra,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(i18nSrc, sandbox);
  vm.runInNewContext(shareSrc, sandbox);
  return sandbox;
}

function makeFakeCanvasDoc() {
  const ops = [];
  const makeCtx = () => ({
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    scale(x, y) { ops.push(['scale', x, y]); },
    fillRect(x, y, w, h) { ops.push(['fillRect', this.fillStyle, x, y, w, h]); },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() { ops.push(['fill', this.fillStyle]); },
    stroke() {},
    clip() {},
    save() {},
    restore() {},
    drawImage() { ops.push(['drawImage']); },
    measureText(s) { return { width: String(s || '').length * 7 }; },
    fillText(t, x, y) { ops.push(['fillText', t, this.fillStyle, this.globalAlpha, x, y]); },
  });
  const doc = {
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext() { return makeCtx(); },
          toDataURL() { return 'data:image/png;base64,AAA'; },
        };
      }
      return {
        tagName: tag.toUpperCase(),
        style: {},
        attrs: {},
        children: [],
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return this.attrs[k] ?? null; },
        appendChild(c) { this.children.push(c); return c; },
        addEventListener() {},
        click() {},
        remove() {},
      };
    },
    body: { appendChild() {} },
    getElementById() { return null; },
  };
  return { doc, ops };
}

test('1. context-menu-i18n supports strictly bilingual vi + en with 0 CJK and retired locale->en fallback', () => {
  const sb = loadModuleInVm();
  const i18n = sb.__agPrismContextMenuI18n;
  assert.deepEqual([...i18n.SUPPORTED_LOCALES], ['vi', 'en']);
  assert.equal(i18n.normalizeLang('vi-VN'), 'vi');
  assert.equal(i18n.normalizeLang('en-US'), 'en');
  assert.equal(i18n.normalizeLang('zh-CN'), 'en');
  assert.equal(i18n.normalizeLang('yue-HK'), 'en');
  assert.equal(i18n.normalizeLang('pt-BR'), 'en');

  const cjkRe = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
  for (const loc of i18n.SUPPORTED_LOCALES) {
    for (const k of i18n.KEYS) {
      const val = i18n.DICT[loc][k];
      assert.equal(typeof val, 'string', `Missing ${loc}.${k}`);
      assert.ok(val.length > 0, `Empty ${loc}.${k}`);
      assert.equal(cjkRe.test(val), false, `Locale ${loc}.${k} must have 0 CJK: ${val}`);
    }
  }
});

test('2. Share card & i18n files enforce hygiene (0 innerHTML, 0 foreignObject, 0 Obsidian Prism branding, <=700 lines, 0 BOM/CRLF)', () => {
  for (const [name, src] of [['i18n', i18nSrc], ['share', shareSrc]]) {
    assert.equal(src.charCodeAt(0) === 0xFEFF, false, `${name} must have no BOM`);
    assert.equal(/\r\n/.test(src), false, `${name} must use LF`);
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|DOMParser|foreignObject/i.test(src), false, `${name} forbidden sink`);
    assert.equal(/:has\(/.test(src), false, `${name} forbidden :has(`);
    assert.equal(/obsidian[- ]prism/i.test(src), false, `${name} must not reference Obsidian Prism`);
    const lines = src.split('\n').length - 1;
    assert.ok(lines <= 700, `${name} lines ${lines} <= 700`);
    assert.ok(Buffer.byteLength(src, 'utf8') <= 40960, `${name} <= 40KB`);
  }
  assert.equal(shareSrc.includes('openShareCardModal'), false, 'Retired long-image share card modal must stay absent');
  assert.equal(shareSrc.includes('renderShareCardCanvas'), false, 'Retired long-image canvas renderer must stay absent');
});

test('3. exportTurnsToMarkdown cleans zero-width chars, preserves fenced blocks, and omits disk paths', () => {
  const sb = loadModuleInVm();
  const md = sb.__agPrismContextMenuShareCard.exportTurnsToMarkdown(
    [
      { role: 'user', text: 'Check\u200B `a.js`\n\n\n\nplease' },
      {
        role: 'assistant',
        markdown: '```js\nconst x = 1;\n```',
        codeBlocks: [{ lang: 'js', code: 'const x = 1;' }, { lang: 'ts', code: 'const y = 2;' }],
        images: [{ name: 'preview.png' }],
      },
    ],
    { lang: 'en' }
  );
  assert.equal(md.includes('\u200B'), false);
  assert.ok(md.includes('## User\n\nCheck `a.js`\n\nplease'));
  assert.ok(md.includes('```js\nconst x = 1;\n```'));
  assert.ok(md.includes('```ts\nconst y = 2;\n```'));
  assert.ok(md.includes('![preview.png](image:preview.png)'));
  assert.equal(md.match(/const x = 1;/g).length, 1);

  const mdVi = sb.__agPrismContextMenuShareCard.exportTurnsToMarkdown([{ role: 'user', text: 'Xin chào' }], { lang: 'vi' });
  assert.ok(mdVi.includes('## Người dùng\n\nXin chào'));
});

test('4. Long-image share card renderer & modal stay retired while Markdown export and lightbox helpers remain available', () => {
  const { doc } = makeFakeCanvasDoc();
  const body = doc.createElement('div');
  body.tagName = 'BODY';
  doc.body = body;
  const sb = loadModuleInVm({ document: doc });
  const sc = sb.__agPrismContextMenuShareCard;
  assert.equal(sc.openShareCardModal, undefined);
  assert.equal(sc.renderShareCardCanvas, undefined);
  assert.equal(typeof sc.exportTurnsToMarkdown, 'function');
  assert.equal(typeof sc.openClipboardDiffModal, 'function');
  assert.equal(typeof sc.openImageLightboxFallback, 'function');
  const dlg = sc.openClipboardDiffModal({ doc, lang: 'vi', codeText: 'a\nb', clipText: 'a\nc' });
  assert.ok(dlg);
  dlg.destroy();
});

test('5. computeClipboardLineDiff & saveCodeBlockToFile work with LCS and save fallback', async () => {
  const { doc } = makeFakeCanvasDoc();
  const sb = loadModuleInVm({ document: doc });
  const sc = sb.__agPrismContextMenuShareCard;

  const same = sc.computeClipboardLineDiff('a\nb\n', 'a\nb\n');
  assert.equal(same.identical, true);
  assert.deepEqual({ ...same.stats }, { added: 0, removed: 0 });

  const diff = sc.computeClipboardLineDiff('a\nb\nc\n', 'a\nb2\nc\nd\n');
  assert.equal(diff.identical, false);
  assert.deepEqual({ ...diff.stats }, { added: 2, removed: 1 });

  let pickedName = '';
  const pickerRes = await sc.saveCodeBlockToFile('const x = 1;', {
    lang: 'javascript',
    win: {
      showSaveFilePicker: async ({ suggestedName }) => {
        pickedName = suggestedName;
        return { createWritable: async () => ({ write: async () => {}, close: async () => {} }) };
      },
    },
    doc,
  });
  assert.equal(pickerRes.ok, true);
  assert.equal(pickerRes.method, 'picker');
  assert.equal(pickedName, 'snippet.js');
});

test('6. context-menu-styles defines concrete --ag-prism-* popover surface tokens for dark, warm, light, and host themes', () => {
  const stylesSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'context-menu', 'context-menu-styles.js'), 'utf8');
  assert.ok(stylesSrc.includes('--ag-prism-bg-popover:#17181ef5;'), 'Dark popover bg token must be defined');
  assert.ok(stylesSrc.includes('--ag-prism-bg-popover:#fffffff7;'), 'Light popover bg token must be defined');
  assert.ok(stylesSrc.includes('--ag-prism-border-default:#ffffff24;'), 'Dark popover border token must be defined');
  assert.equal(/:has\(/.test(stylesSrc), false, 'context-menu-styles must contain 0 :has(');
});
