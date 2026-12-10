// E2E for v1.1 features: offscreen fallback, link hints, help overlay, options.
// Run: xvfb-run -a -s "-screen 0 1400x900x24" node e2e-105.mjs
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = process.env.EXT || ROOT;
const ART = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(ART, { recursive: true });
const FIXTURE = path.join(ROOT, 'tests', 'fixture.html');
const CHROME = process.env.CHROME_PATH || '/home/ubuntu/.hermes/tools/chromium-1208/chrome-linux/chrome';
const PORT = Number(process.env.PORT || 8937);
const BASE = `http://127.0.0.1:${PORT}`;
const TARGET = '/target';
const tallBody = Array.from({ length: 180 }, (_, i) =>
  `<p>filler line ${i} — alpha beta gamma delta epsilon</p>`).join('');
const TALL = `<!doctype html><meta charset="utf-8"><title>tall</title>
<style>body{font:16px/1.5 monospace;margin:24px;max-width:760px}p{margin:6px 0}</style>
<body>${tallBody}<p id="needle">below the fold zebraunicorn appears here</p></body>`;
const KOREAN = `<!doctype html><meta charset="utf-8"><title>korean</title>
<style>body{font:16px/1.5 "Noto Sans CJK KR","Noto Sans KR",sans-serif;margin:24px;max-width:760px}p{margin:6px 0}</style>
<body><p id="ko-hangul">한글</p><p id="ko-hangugeo">한국어</p><p id="ko-gap">값</p><p id="ko-bap">밥</p><p id="ko-flash">플래시</p></body>`;
const KOREAN_TALL = `<!doctype html><meta charset="utf-8"><title>korean tall</title>
<style>body{font:16px/1.5 monospace;margin:24px;max-width:760px}p{margin:6px 0}</style>
<body>${Array.from({ length: 180 }, (_, i) => `<p>filler row ${i}</p>`).join('')}<p id="needle">한글</p></body>`;
const DENSE_LINKS = Array.from({ length: 60 }, (_, i) =>
  `<a class="dense" href="/dense-${i}">dense ${i}</a>`).join('');
const LINKS = `<!doctype html><meta charset="utf-8"><title>links</title>
<style>body{font:16px/1.6 monospace;margin:40px 40px 40px 220px}button,input{font:inherit;margin:8px}
.menu{position:fixed;left:8px;z-index:10}
.menu button{display:block;width:160px;margin:2px 0}
#menu-early{top:8px}#menu-late{top:96px}
#dense{position:absolute;left:420px;top:340px;display:grid;grid-template-columns:repeat(10,80px);gap:4px;margin:0}
#dense a{display:block;width:80px;height:20px;overflow:hidden;white-space:nowrap;
  font-size:11px;line-height:20px;margin:0;padding:0}</style>
<body><h1>links</h1><a id="target-link" href="${TARGET}">target link</a>
<button id="button">plain button</button><input id="name" placeholder="Name field">
<input id="bare">
<input id="filled" value="Filled value" placeholder="Filled field">
<textarea id="note" placeholder="Note field"></textarea>
<button disabled>disabled button</button><a href="/hidden" style="display:none">hidden link</a>
<div id="menu-early" class="menu" role="menu">
<button role="menuitem" tabindex="-1">Suggest change</button>
<button role="menuitem" tabindex="-1">Copy</button></div>
<div id="dense">${DENSE_LINKS}</div>
<div id="menu-late" class="menu" role="menu">
<button role="menuitem" tabindex="-1">Select all</button>
<button role="menuitem" tabindex="-1">Copy link</button></div>
<script>
window.__menuClicks = { suggest: 0, copy: 0, selectall: 0, copylink: 0 };
const menuClickKeys = new Map([
  ['Suggest change', 'suggest'], ['Copy', 'copy'],
  ['Select all', 'selectall'], ['Copy link', 'copylink']
]);
document.querySelectorAll('#menu-early button, #menu-late button').forEach((button) => {
  const key = menuClickKeys.get(button.textContent.trim());
  button.addEventListener('click', () => { window.__menuClicks[key] += 1; });
});
</script></body>`;

const LINKS_EXTRA = LINKS.replace('<body>',
  '<body><a id="tab-anchor" href="/tab-anchor" tabindex="-1">tab anchor</a>' +
  '<a id="contents-link" href="/contents" style="display:contents"><span>contents anchor</span></a>' +
  '<a id="ghost-link" href="/ghost" style="position:fixed;left:100px;top:300px;width:100px;height:30px;opacity:0">ghost link</a>' +
  '<a id="offscreen-link" href="/offscreen" style="position:fixed;left:-80px;top:300px;width:100px;height:30px">offscreen link</a>');

const results = [];
let failed = 0;
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (e) { failed++; results.push({ name, ok: false, err: e.message }); console.log(`FAIL  ${name}\n      ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const server = http.createServer((req, res) => {
  if (req.url === '/tall') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(TALL); return; }
  if (req.url === '/korean') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(KOREAN); return; }
  if (req.url === '/korean-tall') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(KOREAN_TALL); return; }
  if (req.url === '/links') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(LINKS); return; }
  if (req.url === '/links-extra') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(LINKS_EXTRA); return; }
  if (req.url === TARGET) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>target</title><h1>target</h1>'); return; }
  if (req.url.startsWith('/fixture')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(FIXTURE)); return; }
  res.writeHead(404); res.end('nope');
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vimflash-105-'));
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  executablePath: CHROME,
  viewport: { width: 1280, height: 720 },
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-search-engine-choice-screen'
  ]
});
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const page = context.pages()[0] || await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

const host = () => page.locator('#lazyvim-flash-host');
async function state() {
  return page.evaluate(() => {
    const el = document.getElementById('lazyvim-flash-host');
    if (!el) return null;
    try { return JSON.parse(el.dataset.vimflashState); } catch { return null; }
  });
}
async function waitState(pred, timeout = 8000, label = 'state') {
  const t0 = Date.now();
  let s = await state();
  while (!s || !pred(s)) {
    if (Date.now() - t0 > timeout) throw new Error(`timeout ${label}: ${JSON.stringify(s)?.slice(0, 700)}`);
    await page.waitForTimeout(50);
    s = await state();
  }
  return s;
}
async function boot(url = '/fixture.html') {
  await page.goto(BASE + url, { waitUntil: 'load' });
  return waitState((s) => s.mode === 'normal' && s.cursor && s.cursor.rect.width > 0, 8000, 'boot');
}
async function key(k, opts = {}) { await page.keyboard.press(k, opts); await page.waitForTimeout(50); }
function extensionId(dir) {
  const digest = crypto.createHash('sha256').update(dir).digest().subarray(0, 16);
  let id = '';
  for (const b of digest) id += String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15));
  return id;
}

try {
  await step('T105-1 offscreen query scrolls to the nearest match', async () => {
    await boot('/tall');
    await key('s');
    await page.keyboard.type('zebraunicorn', { delay: 45 });
    const s = await waitState((s) => s.flash?.query === 'zebraunicorn' && s.flash.offscreenScrolled === true,
      5000, 'offscreen fallback');
    const scrollY = await page.evaluate(() => window.scrollY);
    assert(scrollY > 500, `page did not scroll: ${scrollY}`);
    assert(s.flash.matchCount >= 1, `matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints.length >= 1, `hints ${s.flash.hints.length}`);
    assert(s.mode === 'flash', `mode ${s.mode}`);
    await key('Escape');
  });

  await step('T105-2 g f link hints click a link; Esc cancels', async () => {
    await boot('/links');
    await key('g'); await key('f');
    let s = await waitState((s) => s.mode === 'links', 3000, 'links mode');
    assert(s.links.count >= 3, `link count ${s.links.count}`);
    const link = s.links.items.find((item) => item.kind === 'link');
    assert(link, `no link item: ${JSON.stringify(s.links.items)}`);
    assert(s.links.items.every((item) => item.label), 'missing labels');
    await key(link.label);
    await page.waitForURL('**' + TARGET, { timeout: 5000 });
    assert(page.url().endsWith(TARGET), `url ${page.url()}`);

    await boot('/links');
    await key('g'); await key('f');
    await waitState((s) => s.mode === 'links', 3000, 'links again');
    await key('Escape');
    s = await waitState((s) => s.mode === 'normal' && !s.links, 2000, 'links cancel');
    await key('f'); await key('i');
    s = await waitState((s) => s.lastAction === 'char-find', 2000, 'char find preserved');
  });

  await step('T105-3 g F opens a link hint in a new tab', async () => {
    await boot('/links');
    await key('g'); await key('F');
    const s = await waitState((s) => s.mode === 'links' && s.links.newTab === true, 3000, 'new-tab links');
    const link = s.links.items.find((item) => item.kind === 'link');
    assert(link, 'no link item');
    const [popup] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }),
      key(link.label)
    ]);
    await popup.waitForURL('**' + TARGET, { timeout: 5000 });
    assert(popup.url().endsWith(TARGET), `new tab url ${popup.url()}`);
    await popup.close();
    await page.bringToFront();
  });

  await step('T105-4 ? opens help, Esc closes, visual survives', async () => {
    await boot();
    await page.keyboard.press('Shift+/');
    let s = await waitState((s) => s.helpOpen === true, 3000, 'help open');
    const info = await page.evaluate(() => {
      const root = document.getElementById('lazyvim-flash-host')?.shadowRoot;
      const el = root?.querySelector('#lazyvim-help');
      return {
        exists: Boolean(el), hidden: el?.hidden, text: el?.textContent || '',
        dialog: el?.getAttribute('role'), modal: el?.getAttribute('aria-modal')
      };
    });
    assert(info.exists && !info.hidden, `help overlay not visible: ${JSON.stringify(info)}`);
    assert(info.dialog === 'dialog' && info.modal === 'true', 'help is not an accessible dialog');
    assert(info.text.includes('g f') && info.text.includes('Options'), 'help content missing link hints/options');
    await key('Escape');
    s = await waitState((s) => s.helpOpen === false, 2000, 'help close');

    await key('v');
    await page.keyboard.press('Shift+/');
    s = await waitState((s) => s.helpOpen === true, 3000, 'visual help');
    assert(s.mode === 'visual', `visual mode lost: ${s.mode}`);
    await key('Escape');
    s = await waitState((s) => s.helpOpen === false && s.mode === 'visual', 2000, 'visual close');
  });

  await step('T105-5 options page changes hint size live', async () => {
    const id = extensionId(EXT);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options/options.html`, { waitUntil: 'load' });
    await options.waitForSelector('#hint-size', { timeout: 5000 });
    const version = await options.evaluate(() => chrome.runtime.getManifest().version);
    assert(version, 'options page has no version');
    await options.fill('#hint-size', '20');
    await options.dispatchEvent('#hint-size', 'change');
    await options.waitForFunction(() => document.getElementById('status')?.textContent === 'Saved',
      null, { timeout: 3000 });
    await options.close();

    await boot('/fixture');
    await key('s');
    await page.keyboard.type('a', { delay: 50 });
    await waitState((s) => s.flash?.query === 'a' && s.flash.hints.length > 0, 3000, 'hints for size');
    const metrics = await page.evaluate(() => {
      const root = document.getElementById('lazyvim-flash-host')?.shadowRoot;
      const hint = root?.querySelector('.hint:not([hidden])');
      const style = hint ? getComputedStyle(hint) : null;
      return hint ? { width: style.width, height: style.height, font: style.fontSize } : null;
    });
    assert(metrics && metrics.width === '20px' && metrics.height === '20px', `bad hint metrics ${JSON.stringify(metrics)}`);
    await key('Escape');

    const options2 = await context.newPage();
    await options2.goto(`chrome-extension://${id}/options/options.html`, { waitUntil: 'load' });
    await options2.fill('#hint-size', '16');
    await options2.dispatchEvent('#hint-size', 'change');
    await options2.waitForFunction(() => document.getElementById('status')?.textContent === 'Saved',
      null, { timeout: 3000 });
    await options2.close();
  });

  await step('T105-6 empty text fields show the hint in their placeholder', async () => {
    await boot('/links');
    await key('g'); await key('f');
    let s = await waitState((s) => s.mode === 'links', 3000, 'placeholder links');
    const placeholderItems = s.links.items.filter((item) => item.placeholder === true);
    assert(placeholderItems.length === 3,
      `placeholder items ${placeholderItems.length}: ${JSON.stringify(s.links.items)}`);

    const nameItem = s.links.items.find((item) => item.text === 'Name field');
    const noteItem = s.links.items.find((item) => item.text === 'Note field');
    const filledItem = s.links.items.find((item) => item.text === 'Filled value');
    const bareItem = s.links.items.find((item) => item.text === '' && item.placeholder === true);
    assert(nameItem && nameItem.placeholder === true, `#name item ${JSON.stringify(nameItem)}`);
    assert(noteItem && noteItem.placeholder === true, `#note item ${JSON.stringify(noteItem)}`);
    assert(bareItem && bareItem.placeholder === true, `#bare item ${JSON.stringify(bareItem)}`);
    assert(filledItem && filledItem.placeholder === false,
      `#filled item ${JSON.stringify(filledItem)}`);

    let live = await page.evaluate(() => {
      const read = (id) => {
        const el = document.getElementById(id);
        return el ? { placeholder: el.getAttribute('placeholder'), value: el.value } : null;
      };
      return { name: read('name'), bare: read('bare'), note: read('note'), filled: read('filled') };
    });
    assert(live.name.placeholder === nameItem.label,
      `#name live placeholder ${live.name.placeholder} != ${nameItem.label}`);
    assert(live.note.placeholder === noteItem.label,
      `#note live placeholder ${live.note.placeholder} != ${noteItem.label}`);
    assert(live.bare.placeholder === bareItem.label,
      `#bare live placeholder ${live.bare.placeholder} != ${bareItem.label}`);
    assert(live.filled.placeholder === 'Filled field' && live.filled.value === 'Filled value',
      `#filled changed: ${JSON.stringify(live.filled)}`);

    const visibleHints = await page.evaluate(() => {
      const root = document.getElementById('lazyvim-flash-host')?.shadowRoot;
      if (!root) return null;
      return [...root.querySelectorAll('.hint')].filter((el) => !el.hidden)
        .map((el) => el.textContent);
    });
    assert(visibleHints, 'no shadow root');
    assert(visibleHints.length === s.links.items.length - placeholderItems.length,
      `visible hints ${visibleHints.length}, expected ${s.links.items.length - placeholderItems.length}`);
    assert(visibleHints.includes(filledItem.label), '#filled overlay hint missing');
    for (const item of placeholderItems) {
      assert(!visibleHints.includes(item.label), `overlay badge drawn for ${item.label}`);
    }

    await key('Escape');
    s = await waitState((s) => s.mode === 'normal' && !s.links, 2000, 'placeholder links exit');
    live = await page.evaluate(() => {
      const read = (id) => {
        const el = document.getElementById(id);
        return el ? { placeholder: el.getAttribute('placeholder'), value: el.value } : null;
      };
      return { name: read('name'), bare: read('bare'), note: read('note'), filled: read('filled') };
    });
    assert(live.name.placeholder === 'Name field', `#name restored ${live.name.placeholder}`);
    assert(live.note.placeholder === 'Note field', `#note restored ${live.note.placeholder}`);
    assert(live.bare.placeholder === null, `#bare still has ${live.bare.placeholder}`);
    assert(live.filled.placeholder === 'Filled field' && live.filled.value === 'Filled value',
      `#filled changed on exit: ${JSON.stringify(live.filled)}`);

    await key('g'); await key('f');
    s = await waitState((s) => s.mode === 'links', 3000, 'placeholder links re-enter');
    const noteAgain = s.links.items.find((item) => item.text === 'Note field');
    assert(noteAgain && noteAgain.placeholder === true,
      `#note re-enter item ${JSON.stringify(noteAgain)}`);
    live = await page.evaluate(() => ({
      placeholder: document.getElementById('note').getAttribute('placeholder')
    }));
    assert(live.placeholder === noteAgain.label,
      `#note re-entered placeholder ${live.placeholder} != ${noteAgain.label}`);
    await key(noteAgain.label);
    s = await waitState((s) => s.mode === 'normal' && !s.links, 3000, 'note activated');
    const focused = await page.evaluate(() => ({
      id: document.activeElement?.id,
      placeholder: document.getElementById('note').getAttribute('placeholder')
    }));
    assert(focused.id === 'note', `activeElement ${focused.id}`);
    assert(focused.placeholder === 'Note field', `#note activation restored ${focused.placeholder}`);
  });

  await step('T105-7 menu hints after the 52-candidate cap', async () => {
    await boot('/links-extra');
    await key('g'); await key('f');
    let s = await waitState((s) => s.mode === 'links', 3000, 'menu links');
    assert(s.links.items.length <= 52, `item count ${s.links.items.length}`);
    const texts = s.links.items.map((item) => item.text);
    const tabAnchor = s.links.items.find((item) => item.text === 'tab anchor');
    assert(tabAnchor && tabAnchor.label, `tabindex=-1 anchor missing: ${JSON.stringify(texts)}`);
    const contentsAnchor = s.links.items.find((item) => item.text === 'contents anchor');
    assert(contentsAnchor && contentsAnchor.label, `display:contents anchor missing: ${JSON.stringify(texts)}`);
    assert(!s.links.items.some((item) => item.text === 'ghost link'), 'opacity:0 link was hinted');
    assert(!s.links.items.some((item) => item.text === 'offscreen link'), 'off-screen link was hinted');
    for (const text of ['Suggest change', 'Copy', 'Select all', 'Copy link']) {
      const item = s.links.items.find((candidate) => candidate.text === text);
      assert(item && item.label, `no label for ${text}: ${JSON.stringify(texts)}`);
    }

    const selectAll = s.links.items.find((item) => item.text === 'Select all');
    await key(selectAll.label);
    await waitState((s) => s.mode === 'normal' && !s.links, 3000, 'late menu activated');
    let clicks = await page.evaluate(() => window.__menuClicks);
    assert(clicks.selectall === 1, `Select all clicks ${JSON.stringify(clicks)}`);

    await key('g'); await key('f');
    s = await waitState((s) => s.mode === 'links', 3000, 'menu links again');
    const suggest = s.links.items.find((item) => item.text === 'Suggest change');
    assert(suggest && suggest.label, 'no label for Suggest change on re-entry');
    await key(suggest.label);
    await waitState((s) => s.mode === 'normal' && !s.links, 3000, 'early menu activated');
    clicks = await page.evaluate(() => window.__menuClicks);
    assert(clicks.suggest === 1, `Suggest change clicks ${JSON.stringify(clicks)}`);
  });

  await step('T105-KO-1 gksrmf types the full 두벌식 keys and jumps to 한글', async () => {
    await boot('/korean');
    const before = await page.evaluate(() => document.body.innerText);
    await key('s');
    await page.keyboard.type('gksrmf', { delay: 40 });
    const s = await waitState((s) => s.flash?.query === 'gksrmf', 5000, 'jamo full query');
    assert(s.flash.matchCount === 1, `matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints.length === 1, `hints ${s.flash.hints.length}`);
    assert(s.flash.hints[0].text === '한글', `hint text ${JSON.stringify(s.flash.hints[0].text)}`);
    await page.screenshot({ path: path.join(ART, 'ko-105-jamo.png') });
    await key(s.flash.hints[0].label);
    const jumped = await waitState((s) => s.mode === 'normal' && !s.flash, 3000, 'jamo jump');
    assert(jumped.cursor.char === '한', `cursor char ${JSON.stringify(jumped.cursor.char)}`);
    assert(jumped.cursor.text.includes('한글'), `cursor line ${JSON.stringify(jumped.cursor.text)}`);
    const after = await page.evaluate(() => document.body.innerText);
    assert(after === before, 'page text changed');
  });

  await step('T105-KO-2 g reserves r for the 초성 extension and gr matches both words', async () => {
    await boot('/korean');
    await key('s');
    await page.keyboard.type('g', { delay: 40 });
    let s = await waitState((s) => s.flash?.query === 'g', 3000, 'jamo prefix');
    const labels = s.flash.hints.map((hint) => hint.label);
    assert(!labels.includes('r'), `r offered as a label: ${labels.join('')}`);
    assert(!labels.includes('k'), `k offered as a label: ${labels.join('')}`);
    await key('r');
    s = await waitState((s) => s.flash?.query === 'gr', 3000, 'chosung prefix');
    assert(s.flash.matchCount === 2, `matchCount ${s.flash.matchCount}`);
    const texts = s.flash.hints.map((hint) => hint.text).sort();
    assert(JSON.stringify(texts) === JSON.stringify(['한국', '한글']), `hint texts ${JSON.stringify(texts)}`);
    const hint = s.flash.hints.find((item) => item.text === '한글');
    assert(hint, 'no 한글 hint');
    await key(hint.label);
    const jumped = await waitState((s) => s.mode === 'normal' && !s.flash, 3000, 'chosung jump');
    assert(jumped.cursor.char === '한', `cursor char ${JSON.stringify(jumped.cursor.char)}`);
  });

  await step('T105-KO-2b compat jamo ㅎㄱ maps through 초성 and matches both words', async () => {
    await boot('/korean');
    await key('s');
    await page.keyboard.insertText('ㅎㄱ');
    const s = await waitState((s) => s.flash?.query === 'ㅎㄱ', 3000, 'compat jamo query');
    assert(s.flash.matchCount === 2, `matchCount ${s.flash.matchCount}`);
    const texts = s.flash.hints.map((hint) => hint.text).sort();
    assert(JSON.stringify(texts) === JSON.stringify(['한국', '한글']), `hint texts ${JSON.stringify(texts)}`);
    assert(s.flash.hints.every((hint) => ['한국', '한글'].includes(hint.text)),
      `unexpected hints ${JSON.stringify(texts)}`);
    const hangugeoHint = s.flash.hints.find((hint) => hint.text === '한국');
    assert(hangugeoHint, `no 한국 hint: ${JSON.stringify(texts)}`);
    await key(hangugeoHint.label);
    const jumped = await waitState((s) => s.mode === 'normal' && !s.flash, 3000, 'compat jamo jump');
    assert(jumped.cursor.char === '한', `cursor char ${JSON.stringify(jumped.cursor.char)}`);
    assert(jumped.cursor.text.includes('한국어'), `cursor line ${JSON.stringify(jumped.cursor.text)}`);
  });

  await step('T105-KO-3 gr is two 초성 hits and grd narrows to 한국어', async () => {
    await boot('/korean');
    await key('s');
    await page.keyboard.type('gr', { delay: 40 });
    let s = await waitState((s) => s.flash?.query === 'gr', 3000, 'chosung two');
    assert(s.flash.matchCount === 2, `matchCount ${s.flash.matchCount}`);
    const labels = s.flash.hints.map((hint) => hint.label);
    assert(!labels.includes('d'), `d offered as a label: ${labels.join('')}`);
    await page.keyboard.type('d', { delay: 40 });
    s = await waitState((s) => s.flash?.query === 'grd', 3000, 'chosung three');
    assert(s.flash.matchCount === 1, `matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints.length === 1, `hints ${s.flash.hints.length}`);
    assert(s.flash.hints[0].text === '한국어', `hint text ${JSON.stringify(s.flash.hints[0].text)}`);
    await page.screenshot({ path: path.join(ART, 'ko-105-chosung.png') });
  });

  await step('T105-KO-4 r reaches 값/글/국 and q reaches only 밥', async () => {
    await boot('/korean');
    await key('s');
    await page.keyboard.type('r', { delay: 40 });
    let s = await waitState((s) => s.flash?.query === 'r', 3000, 'jamo r');
    assert(s.flash.matchCount === 3, `matchCount ${s.flash.matchCount}`);
    const rTexts = s.flash.hints.map((hint) => hint.text).sort();
    assert(rTexts.includes('값') && rTexts.includes('글') && rTexts.includes('국'),
      `hint texts ${JSON.stringify(rTexts)}`);

    await boot('/korean');
    await key('s');
    await page.keyboard.type('q', { delay: 40 });
    s = await waitState((s) => s.flash?.query === 'q', 3000, 'jamo q');
    assert(s.flash.matchCount === 1, `matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints[0].text === '밥', `hint text ${JSON.stringify(s.flash.hints[0].text)}`);
    assert(!s.flash.hints.some((hint) => hint.text === '값'), 'q matched 값');
  });

  await step('T105-KO-5 a literal 한글 query keeps the exact Korean match', async () => {
    await boot('/korean');
    const before = await page.evaluate(() => document.body.innerText);
    await key('s');
    await page.keyboard.insertText('한글');
    const s = await waitState((s) => s.flash?.query === '한글', 3000, 'literal hangul');
    assert(s.flash.matchCount === 1, `matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints.length === 1, `hints ${s.flash.hints.length}`);
    const exact = s.flash.hints.filter((hint) => hint.text === '한글');
    assert(exact.length === 1, `exact 한글 hints ${exact.length}: ${JSON.stringify(s.flash.hints.map((h) => h.text))}`);
    await key(exact[0].label);
    const jumped = await waitState((s) => s.mode === 'normal' && !s.flash, 3000, 'literal jump');
    assert(jumped.cursor.char === '한', `cursor char ${JSON.stringify(jumped.cursor.char)}`);
    const after = await page.evaluate(() => document.body.innerText);
    assert(after === before, 'page text changed');
  });

  await step('T105-KO-6 gksrmf scrolls offscreen to the Korean needle', async () => {
    await boot('/korean-tall');
    await key('s');
    await page.keyboard.type('gksrmf', { delay: 40 });
    const s = await waitState((s) => s.flash?.query === 'gksrmf' && s.flash.offscreenScrolled === true,
      6000, 'korean offscreen');
    const scrollY = await page.evaluate(() => window.scrollY);
    assert(scrollY > 500, `page did not scroll: ${scrollY}`);
    assert(s.flash.matchCount >= 1, `matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints.some((hint) => hint.text === '한글'), 'no 한글 hint after scroll');
    assert(s.mode === 'flash', `mode ${s.mode}`);
    await page.screenshot({ path: path.join(ART, 'ko-105-offscreen.png') });
    await key('Escape');
  });

  await step('no page errors', async () => {
    assert(errors.length === 0, errors.slice(0, 5).join(' | '));
  });
} finally {
  console.log('\n---- summary ----');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.err ? '\n      ' + r.err : ''}`);
  console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
  await context.close();
  server.close();
  process.exit(failed ? 1 : 0);
}
