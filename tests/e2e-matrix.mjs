// Real-Chromium E2E matrix for LazyVim Flash (500+ cases).
// Run: xvfb-run -a -s "-screen 0 1400x900x24" node e2e-matrix.mjs
// Optional: MATRIX_CATEGORY=shortcuts|motions|flash|scroll|ime MATRIX_LIMIT=20
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = ROOT;
const FIXTURE = path.join(ROOT, 'tests', 'fixture.html');
const CHROME = process.env.CHROME_PATH || '/home/ubuntu/.hermes/tools/chromium-1208/chrome-linux/chrome';
const PORT = Number(process.env.MATRIX_PORT || 8941);
const BASE = `http://127.0.0.1:${PORT}`;
const ART = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(ART, { recursive: true });
const ONLY = process.env.MATRIX_CATEGORY || '';
const LIMIT = Number(process.env.MATRIX_LIMIT || 0);
const CASE_TIMEOUT = Number(process.env.MATRIX_CASE_TIMEOUT || 6000);

// ---------------------------------------------------------------- fixture text
const P1 = 'alpha beta gamma delta epsilon zeta eta theta iota kappa';
const P2 = 'flash appears here. flash again. final flash.';
const PH = 'foo-bar-baz qux zap';
const PS = 'Alpha one. Beta two! Gamma three? Delta four.';
const PB = '(alpha beta) [gamma delta] {epsilon zeta}';
const PKO = '플래시 한글 검색 테스트입니다. 플래시 점프.';
const LABELS = 'asdfghjklqwertyuiopzxcvbnmASDFGHJKLQWERTYUIOPZXCVBNM';

// ---------------------------------------------------------------- case registry
const CASES = [];
function C(category, id, expected, steps, run) {
  CASES.push({ category, id, expected, steps, run });
}

// ---------------------------------------------------------------- failures / checks
class CheckFailure extends Error {
  constructor(expected, actual, detail) {
    super(detail || 'expectation failed');
    this.expected = expected;
    this.actual = actual;
  }
}
function eq(actual, expected, detail = '') {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new CheckFailure(expected, actual, detail);
  }
  return actual;
}
function ok(cond, expected, actual, detail = '') {
  if (!cond) throw new CheckFailure(expected, actual, detail);
  return actual;
}

// ---------------------------------------------------------------- oracle
// Independent DOM oracle for flash match counts / unique word anchors /
// continuation characters. It mirrors the extension's *contract* (viewport)
// without calling extension code.
const ORACLE_SRC = `(() => {
  const LABELS = 'asdfghjklqwertyuiopzxcvbnmASDFGHJKLQWERTYUIOPZXCVBNM';
  const WORD = /[\\p{L}\\p{N}_]/u;
  const SKIP = new Set(['SCRIPT','STYLE','NOSCRIPT','TEXTAREA','INPUT','SELECT','OPTION','TEMPLATE']);
  const fold = c => /\\p{Script=Latin}/u.test(c) ? c.toLowerCase() : c;
  window.__vfOracle = (query, rootSel) => {
    const rootEl = rootSel ? document.querySelector(rootSel) : document.body;
    if (!query || !rootEl) return { count: 0, hints: 0, cont: '', cs: false };
    const cs = Array.from(query).some(c => c !== fold(c));
    const needle = cs ? query : Array.from(query).map(fold).join('');
    if (!needle) return { count: 0, hints: 0, cont: '', cs };
    const mx = innerWidth * 0.05, my = innerHeight * 0.05;
    const bounds = { left: -mx, top: -my, right: innerWidth + mx, bottom: innerHeight + my };
    const inter = r => r.right >= bounds.left && r.left <= bounds.right &&
      r.bottom >= bounds.top && r.top <= bounds.bottom;
    const clipFor = el => {
      let r = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      const chain = [];
      for (let e = el; e && e !== document.documentElement; e = e.parentElement) chain.push(e);
      for (const e of chain.reverse()) {
        let st;
        try { st = getComputedStyle(e); } catch { continue; }
        if (['auto','scroll','hidden','clip'].includes(st.overflowX) ||
            ['auto','scroll','hidden','clip'].includes(st.overflowY)) {
          const b = e.getBoundingClientRect();
          r = {
            left: Math.max(r.left, b.left), top: Math.max(r.top, b.top),
            right: Math.min(r.right, b.right), bottom: Math.min(r.bottom, b.bottom)
          };
        }
      }
      return r;
    };
    const range = document.createRange();
    let count = 0;
    const cont = new Set();
    const anchors = new Set();
    let nodeSeq = 0;
    const nodeIds = new WeakMap();
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const el = node.parentElement;
      if (!el || el.closest('#lazyvim-flash-host') || SKIP.has(el.tagName)) continue;
      try {
        if (typeof el.checkVisibility === 'function' &&
            el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue;
      } catch {}
      const er = el.getBoundingClientRect();
      if (er.width <= 0 || er.height <= 0) continue;
      if (!inter({ left: er.left, top: er.top, right: er.right, bottom: er.bottom })) continue;
      const clipRect = clipFor(el);
      const text = node.nodeValue || '';
      const folded = cs ? text : Array.from(text).map(fold).join('');
      let from = 0;
      while (from <= folded.length - needle.length) {
        const at = folded.indexOf(needle, from);
        if (at < 0) break;
        from = at + Math.max(1, needle.length);
        try {
          range.setStart(node, at);
          range.setEnd(node, at + needle.length);
          const r = range.getBoundingClientRect();
          if (!r.width && !r.height) continue;
          if (!inter(r)) continue;
          if (r.right < clipRect.left || r.left > clipRect.right ||
              r.bottom < clipRect.top || r.top > clipRect.bottom) continue;
          count++;
          const end = at + needle.length;
          if (end < text.length) cont.add(cs ? text[end] : fold(text[end]));
          let a = at;
          if (WORD.test(text[a])) {
            while (a > 0 && WORD.test(text[a - 1])) a--;
          }
          let nid = nodeIds.get(node);
          if (nid === undefined) { nid = ++nodeSeq; nodeIds.set(node, nid); }
          anchors.add(nid + ':' + a);
        } catch {}
      }
    }
    const allowed = Array.from(LABELS).filter(l => !cont.has(cs ? l : l.toLowerCase())).length ||
      Array.from(LABELS).length;
    return { count, hints: Math.min(anchors.size, allowed), cont: Array.from(cont).join(''), cs };
  };
})()`;

// ---------------------------------------------------------------- server
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(FIXTURE));
});
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vimflash-matrix-'));
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  executablePath: CHROME,
  viewport: { width: 1280, height: 720 },
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-search-engine-choice-screen',
  ],
});
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const browserVersion = context.browser()?.version?.() || 'unknown';
const pages0 = context.pages();
const page = pages0[0] || (await context.newPage());
page.setDefaultTimeout(3500);
await page.bringToFront();

let active = null;
const pageErrors = [];
page.on('pageerror', (e) => {
  if (active) active.pageErrors.push('pageerror: ' + e.message);
});
page.on('console', (m) => {
  if (active && m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
    active.pageErrors.push('console: ' + m.text());
  }
});

// ---------------------------------------------------------------- page helpers
async function state() {
  return page.evaluate(() => {
    const el = document.getElementById('lazyvim-flash-host');
    if (!el) return null;
    try { return JSON.parse(el.dataset.vimflashState); } catch { return null; }
  });
}
async function waitState(pred, timeout = 3500, label = 'state') {
  const t0 = Date.now();
  let s = await state();
  while (!s || !pred(s)) {
    if (Date.now() - t0 > timeout) {
      const actual = s ? `mode=${s.mode} pending=${JSON.stringify(s.pending)} flash=${JSON.stringify(s.flash?.query)} cursor=${JSON.stringify(s.cursor?.char)}@${s.cursor?.charIndex}` : 'no state';
      throw new CheckFailure(`${label} matched`, actual, `timeout waiting for ${label}`);
    }
    await page.waitForTimeout(40);
    s = await state();
  }
  return s;
}
async function boot() {
  const q = active ? '?case=' + encodeURIComponent(active.id) : '';
  await page.goto(`${BASE}/fixture.html${q}`, { waitUntil: 'load' });
  const s = await waitState((s) => s.mode === 'normal' && s.cursor && s.cursor.rect.width > 0, 8000, 'extension boot');
  await page.evaluate(ORACLE_SRC);
  return s;
}
async function kb(k, ms = 22) {
  if (active) active.trace.push(k);
  await page.keyboard.press(k);
  if (ms) await page.waitForTimeout(ms);
}
async function kbSeq(keys, ms = 22) {
  for (const k of keys) await kb(k, ms);
}
async function insertText(text) {
  if (active) active.trace.push('insertText:' + JSON.stringify(text));
  await page.keyboard.insertText(text);
  await page.waitForTimeout(90);
}
async function anchorAt(sel, { x = 4, y = 10, settles = 120 } = {}) {
  if (active) active.trace.push('click:' + sel);
  await page.locator(sel).scrollIntoViewIfNeeded();
  await page.waitForTimeout(settles);
  const box = await page.locator(sel).boundingBox();
  const py = Math.max(1, Math.min(y, box.height / 2));
  await page.locator(sel).click({ position: { x, y: py } });
  await page.waitForTimeout(settles);
  return waitState((s) => s.mode === 'normal' && s.cursor.text.length > 0, 3000, 'anchor cursor');
}
async function oracle(query, root = null) {
  return page.evaluate(([q, r]) => window.__vfOracle(q, r), [query, root]);
}
async function visibleHintCount() {
  return page.evaluate(() => {
    const sr = document.getElementById('lazyvim-flash-host')?.shadowRoot;
    if (!sr) return -1;
    return [...sr.querySelectorAll('.hint')].filter((e) =>
      !e.hidden && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0).length;
  });
}
async function pillText() {
  return page.evaluate(() =>
    document.getElementById('lazyvim-flash-host')?.shadowRoot?.querySelector('.pill')?.textContent || '');
}
async function activeEl() {
  return page.evaluate(() => {
    const host = document.getElementById('lazyvim-flash-host');
    const shadow = host?.shadowRoot?.activeElement;
    if (shadow) return 'shadow:' + (shadow.id || shadow.tagName);
    const el = document.activeElement;
    return el ? (el.id || el.tagName) : null;
  });
}
async function enterFlash(key = 's') {
  await kb(key);
  return waitState((s) => s.mode === 'flash' && s.flash, 3000, 'flash entry');
}
async function typeFlash(text, prefix = false) {
  if (prefix) {
    if (active) active.trace.push('type:' + JSON.stringify(text));
    await page.keyboard.type(text, { delay: 26 });
    await page.waitForTimeout(80);
  } else {
    await insertText(text);
  }
}
async function openModal() {
  if (active) active.trace.push('openModal');
  await page.locator('#open-test-modal').scrollIntoViewIfNeeded();
  await page.waitForTimeout(120);
  await page.locator('#open-test-modal').click();
  await page.waitForTimeout(720);
  return waitState((s) => s.modal.open === true && s.mode === 'normal', 3500, 'modal open');
}
async function setupScrollBox() {
  await page.evaluate(() => {
    const box = document.getElementById('scroll-box');
    box.style.left = 'auto';
    box.style.right = '8px';
  });
  await page.waitForTimeout(420);
}
async function clickScrollRow(n) {
  if (active) active.trace.push('clickRow:' + n);
  await page.locator('#scroll-box .scroll-row').nth(n - 1).click();
  await page.waitForTimeout(220);
  return waitState((s) => s.cursor.text.includes('tree row ' + n), 3000, 'scroll row ' + n);
}
async function clipboard() {
  await page.waitForTimeout(80);
  return page.evaluate(() => navigator.clipboard.readText());
}
async function newCdp() {
  return context.newCDPSession(page);
}
async function newCDPSession(targetPage) {
  return context.newCDPSession(targetPage || page);
}
async function imeCompose(cdp, text) {
  if (active) active.trace.push('imeCompose:' + JSON.stringify(text));
  await cdp.send('Input.imeSetComposition', {
    text, selectionStart: text.length, selectionEnd: text.length,
  });
  await page.waitForTimeout(140);
}
async function imeCommit(cdp, text) {
  if (active) active.trace.push('imeCommit:' + JSON.stringify(text));
  await cdp.send('Input.insertText', { text });
  await page.waitForTimeout(200);
}
async function imeKey(cdp, key, code, vk) {
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
  });
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
  });
  await page.waitForTimeout(100);
}
async function siteListener() {
  await page.evaluate(() => {
    if (window.__vfSiteInstalled) return;
    window.__vfSiteInstalled = true;
    window.__siteHits = [];
    document.addEventListener('keydown', (e) => {
      window.__siteHits.push({
        key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey,
        alt: e.altKey, meta: e.metaKey, target: (e.target && (e.target.id || e.target.tagName)) || '',
        preventedBefore: e.defaultPrevented,
      });
      e.preventDefault();
    });
  });
}
async function siteHits() {
  return page.evaluate(() => window.__siteHits || []);
}
async function resetSiteHits() {
  await page.evaluate(() => { window.__siteHits = []; });
}
function comboParts(combo) {
  const parts = combo.split('+');
  const key = parts.pop();
  return {
    key,
    ctrl: parts.includes('Control'),
    shift: parts.includes('Shift'),
    alt: parts.includes('Alt'),
    meta: parts.includes('Meta'),
  };
}
function findHit(hits, combo) {
  const p = comboParts(combo);
  return hits.find((h) =>
    String(h.key).toLowerCase() === p.key.toLowerCase() &&
    h.ctrl === p.ctrl && h.shift === p.shift && h.alt === p.alt && h.meta === p.meta);
}
async function runQueryCase(q, opts = {}) {
  await boot();
  if (opts.scroll) {
    await page.locator(opts.scroll).scrollIntoViewIfNeeded();
    await page.waitForTimeout(160);
  }
  if (opts.anchor) await anchorAt(opts.anchor, opts.anchorOpts);
  if (opts.modal) await openModal();
  if (opts.box) {
    await setupScrollBox();
    await clickScrollRow(opts.box);
  }
  const info = await oracle(q, opts.root || null);
  await enterFlash(opts.entry || 's');
  await typeFlash(q, Boolean(opts.prefix));
  const s = await waitState((s) => s.flash && s.flash.query === q, 3500, `flash query ${JSON.stringify(q)}`);
  return { s, info, state: s };
}
async function jumpHint(hint) {
  await kb(hint.label);
  return waitState((s) => s.mode !== 'flash' && !s.flash, 3500, 'flash label jump');
}

// ---------------------------------------------------------------- case timeout
function withTimeout(promise, ms) {
  let timer = 0;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new CheckFailure(`case completes within ${ms}ms`, 'timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ================================================================ 1. SHORTCUTS
const SHORTCUT_KEYS = ['K', 'P', 'F', 'S', 'L', 'R', 'T', 'J', 'O', 'I'];
const OWNED_CTRL = new Set(['D', 'U', 'F', 'B', 'E', 'Y', 'O', 'I']);
// Alt+F is extension-owned since v1.1.3: it turns the mode on (if needed) and enters flash.
const OWNED_ALT = new Set(['F']);
const PASS_SETS_NORMAL = ['Meta', 'Meta+Shift', 'Alt', 'Control+Alt', 'Control+Shift', 'Shift+Alt', 'Meta+Alt'];
for (const set of PASS_SETS_NORMAL) {
  for (const key of SHORTCUT_KEYS) {
    if (set === 'Alt' && OWNED_ALT.has(key)) continue;
    const combo = `${set}+${key}`;
    C('shortcuts', `SC-N-${set.replaceAll('+', '-')}-${key}`,
      `site document keydown receives ${combo} (extension does not own it)`,
      `boot; install site listener; press ${combo}`,
      async () => {
        await boot();
        await siteListener();
        await resetSiteHits();
        await kb(combo, 90);
        const hits = await siteHits();
        const hit = findHit(hits, combo);
        const s = await state();
        const observed = hits.map((h) => h.key).join(',') || 'none';
        ok(Boolean(hit),
          `Key${key} keydown at document (${combo})`,
          `no matching document keydown; events=${observed}; lastAction=${s.lastAction}`,
          `${combo} swallowed before site listener (known shortcut pass-through bug)`);
        return { actual: `delivered; events=${observed}` };
      });
  }
}
// Plain Control: exclude extension-owned Ctrl combos (tested as "handled" below).
for (const key of SHORTCUT_KEYS) {
  if (OWNED_CTRL.has(key)) continue;
  const combo = `Control+${key}`;
  C('shortcuts', `SC-N-Control-${key}`,
    `site document keydown receives ${combo} (not extension-owned)`,
    `boot; install site listener; press ${combo}`,
    async () => {
      await boot();
      await siteListener();
      await resetSiteHits();
      await kb(combo, 90);
      const hits = await siteHits();
      const hit = findHit(hits, combo);
      ok(Boolean(hit), `Key${key} keydown at document (${combo})`,
        `no matching document keydown; events=${hits.map((h) => h.key).join(',') || 'none'}`,
        `${combo} swallowed (known shortcut pass-through bug)`);
      return { actual: `delivered; events=${hits.map((h) => h.key).join(',')}` };
    });
}
// Flash mode pass-through (query entry with visible hints; combos must not edit query).
for (const set of ['Meta', 'Meta+Shift', 'Alt', 'Control+Alt', 'Control+Shift']) {
  for (const key of SHORTCUT_KEYS) {
    if (set === 'Alt' && OWNED_ALT.has(key)) continue;
    const combo = `${set}+${key}`;
    C('shortcuts', `SC-F-${set.replaceAll('+', '-')}-${key}`,
      `flash mode: site document keydown receives ${combo}; query stays empty`,
      `boot; s; install site listener; press ${combo}`,
      async () => {
        await boot();
        await enterFlash();
        await siteListener();
        await resetSiteHits();
        await kb(combo, 90);
        const hits = await siteHits();
        const hit = findHit(hits, combo);
        const s = await state();
        const observed = hits.map((h) => h.key).join(',') || 'none';
        ok(Boolean(hit), `Key${key} keydown at document while flash (${combo})`,
          `no matching document keydown; events=${observed}; mode=${s.mode} query=${JSON.stringify(s.flash?.query)}`,
          `${combo} swallowed in flash mode (known shortcut pass-through bug)`);
        eq(s.mode, 'flash', 'flash mode preserved');
        eq(s.flash?.query, '', 'flash query untouched');
        return { actual: `delivered; events=${observed}; query=""` };
      });
  }
}
// Alt+F is deliberately handled since v1.1.3 (turn on + flash).
C('shortcuts', 'SC-OWN-Alt-f', 'Alt+F is extension-owned: enters flash and never reaches the site listener',
  'boot; install listener; Alt+F', async () => {
    await boot();
    await siteListener();
    await resetSiteHits();
    await kb('Alt+F', 150);
    const hit = findHit(await siteHits(), 'Alt+F');
    const s = await state();
    ok(!hit, 'no Alt+F keydown reaches site', JSON.stringify(hit || {}));
    eq(s.mode, 'flash', 'flash mode entered');
    eq(s.enabled, true, 'enabled after Alt+F');
    return { actual: `mode=flash, lastAction=${s.lastAction}` };
  });
C('shortcuts', 'SC-OWN-Alt-f-flash', 'Alt+F in flash stays extension-owned and leaves the query unchanged',
  'boot; s; install listener; Alt+F', async () => {
    await boot();
    await enterFlash();
    await siteListener();
    await resetSiteHits();
    await kb('Alt+F', 150);
    const hit = findHit(await siteHits(), 'Alt+F');
    const s = await state();
    ok(!hit, 'no Alt+F keydown reaches site in flash', JSON.stringify(hit || {}));
    eq(s.mode, 'flash', 'flash mode preserved');
    eq(s.flash?.query, '', 'flash query untouched');
    return { actual: 'mode=flash, query=""' };
  });
// Control-owned combos are deliberately handled.
C('shortcuts', 'SC-OWN-Ctrl-d', 'Ctrl+d swallowed by extension and scrolls window down ~half page',
  'boot; click p1; install listener; Ctrl+d', async () => {
    await boot();
    await anchorAt('#p1');
    await siteListener();
    await resetSiteHits();
    const y0 = await page.evaluate(() => scrollY);
    const before = await state();
    await kb('Control+d', 400);
    const after = await state();
    const y1 = await page.evaluate(() => scrollY);
    const hit = findHit(await siteHits(), 'Control+d');
    ok(!hit, 'no Control+d keydown reaches site', JSON.stringify(hit || {}));
    ok(y1 > y0 + 200, `scrollY > ${y0 + 200}`, y1);
    ok(after.cursor.rect.y <= 720 && after.cursor.rect.y >= 0, 'cursor remains on screen', JSON.stringify(after.cursor.rect));
    return { actual: `scrollY ${y0}->${y1}, lastAction=${after.lastAction}` };
  });
C('shortcuts', 'SC-OWN-Ctrl-u', 'Ctrl+u swallowed and scrolls back up', 'boot; click p1; Ctrl+d; Ctrl+u', async () => {
  await boot(); await anchorAt('#p1');
  await kb('Control+d', 350);
  const y1 = await page.evaluate(() => scrollY);
  await siteListener(); await resetSiteHits();
  await kb('Control+u', 400);
  const y2 = await page.evaluate(() => scrollY);
  ok(!findHit(await siteHits(), 'Control+u'), 'no Control+u at site', 'hit');
  ok(y2 < y1 - 200, `scrollY < ${y1 - 200}`, y2);
  return { actual: `scrollY ${y1}->${y2}` };
});
C('shortcuts', 'SC-OWN-Ctrl-f', 'Ctrl+f swallowed and scrolls a full page', 'boot; click p1; Ctrl+f', async () => {
  await boot(); await anchorAt('#p1');
  await siteListener(); await resetSiteHits();
  const y0 = await page.evaluate(() => scrollY);
  await kb('Control+f', 450);
  const y1 = await page.evaluate(() => scrollY);
  ok(!findHit(await siteHits(), 'Control+f'), 'no Control+f at site', 'hit');
  ok(y1 - y0 > 500, 'scrolled > 500px', y1 - y0);
  return { actual: `scrollY ${y0}->${y1}` };
});
C('shortcuts', 'SC-OWN-Ctrl-b', 'Ctrl+b swallowed and scrolls a page up', 'boot; click p1; Ctrl+f; Ctrl+b', async () => {
  await boot(); await anchorAt('#p1'); await kb('Control+f', 400);
  const y1 = await page.evaluate(() => scrollY);
  await siteListener(); await resetSiteHits();
  await kb('Control+b', 450);
  const y2 = await page.evaluate(() => scrollY);
  ok(!findHit(await siteHits(), 'Control+b'), 'no Control+b at site', 'hit');
  ok(y2 < y1 - 400, `scrollY < ${y1 - 400}`, y2);
  return { actual: `scrollY ${y1}->${y2}` };
});
C('shortcuts', 'SC-OWN-Ctrl-e', 'Ctrl+e swallowed, scrolls one line, keeps cursor character',
  'boot; click p1; Ctrl+e', async () => {
    await boot(); await anchorAt('#p1');
    await siteListener(); await resetSiteHits();
    const b = await state();
    const y0 = await page.evaluate(() => scrollY);
    await kb('Control+e', 350);
    const a = await state();
    const y1 = await page.evaluate(() => scrollY);
    ok(!findHit(await siteHits(), 'Control+e'), 'no Control+e at site', 'hit');
    eq(y1 - y0, 28, 'one line scroll');
    eq(a.cursor.char, b.cursor.char, 'cursor character preserved');
    return { actual: `scroll ${y0}->${y1}, char ${b.cursor.char}` };
  });
C('shortcuts', 'SC-OWN-Ctrl-y', 'Ctrl+y swallowed, scrolls one line up', 'boot; click p1; Ctrl+e; Ctrl+y', async () => {
  await boot(); await anchorAt('#p1'); await kb('Control+e', 300);
  const y1 = await page.evaluate(() => scrollY);
  await siteListener(); await resetSiteHits();
  await kb('Control+y', 350);
  const y2 = await page.evaluate(() => scrollY);
  ok(!findHit(await siteHits(), 'Control+y'), 'no Control+y at site', 'hit');
  eq(y1 - y2, 28, 'one line scroll up');
  return { actual: `scroll ${y1}->${y2}` };
});
C('shortcuts', 'SC-OWN-Ctrl-o', 'Ctrl+o swallowed and walks the jump list back', 'boot; click p1; G; Ctrl+o', async () => {
  await boot(); await anchorAt('#p1'); await kb('G', 250);
  await siteListener(); await resetSiteHits();
  await kb('Control+o', 250);
  const s = await state();
  ok(!findHit(await siteHits(), 'Control+o'), 'no Control+o at site', 'hit');
  ok(s.cursor.text.includes('alpha beta'), 'jumped back to p1', s.cursor.text);
  eq(s.lastAction, 'jump-back', 'last action');
  return { actual: `cursor=${JSON.stringify(s.cursor.text.slice(0, 20))}` };
});
C('shortcuts', 'SC-OWN-Ctrl-i', 'Ctrl+i swallowed and walks the jump list forward', 'boot; click p1; G; Ctrl+o; Ctrl+i', async () => {
  await boot(); await anchorAt('#p1'); await kb('G', 250); await kb('Control+o', 250);
  await siteListener(); await resetSiteHits();
  await kb('Control+i', 250);
  const s = await state();
  ok(!findHit(await siteHits(), 'Control+i'), 'no Control+i at site', 'hit');
  eq(s.cursor.lineIndex, s.index.lines - 1, 'forward to G target');
  return { actual: `line=${s.cursor.lineIndex}/${s.index.lines - 1}` };
});
// Control works while a page input owns focus (extension must defer entirely).
for (const combo of ['Control+K', 'Meta+K', 'Control+Shift+K', 'Alt+K', 'Control+Alt+K', 'Meta+Shift+K']) {
  C('shortcuts', `SC-INPUT-${combo.replaceAll('+', '-')}`,
    `page input focused: site document keydown receives ${combo}`,
    `boot; click #text-input; install listener; press ${combo}`,
    async () => {
      await boot();
      await page.locator('#text-input').click();
      await page.waitForTimeout(120);
      await siteListener();
      await resetSiteHits();
      await kb(combo, 90);
      const hit = findHit(await siteHits(), combo);
      ok(Boolean(hit), `Key${comboParts(combo).key} at document while input focused`,
        `events=${(await siteHits()).map((h) => h.key).join(',') || 'none'}`);
      return { actual: 'delivered while page input focused' };
    });
}

// ================================================================ 2. MOTIONS
function motionC(id, expected, steps, run) {
  C('motions', id, expected, steps, run);
}
// h/l
const HL = [
  ['l', ['l'], 1], ['ll', ['l', 'l'], 2], ['lll', ['l', 'l', 'l'], 3],
  ['l9', ['l', 'l', 'l', 'l', 'l', 'l', 'l', 'l', 'l'], 9],
  ['2l', ['2', 'l'], 2], ['3l', ['3', 'l'], 3], ['5l', ['5', 'l'], 5],
  ['20l', ['2', '0', 'l'], 20], ['1l', ['1', 'l'], 1],
];
for (const [tag, keys, ci] of HL) {
  motionC(`MO-HL-${tag}`, `p1 start; ${keys.join('')} -> charIndex ${ci}`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, `${keys.join('')} charIndex`);
      eq(s.cursor.char, P1[ci], 'char under cursor');
      eq(s.pending, '', 'no pending count left');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
const HLH = [['h1', ['l', 'h'], 0], ['h2', ['l', 'l', 'h'], 1], ['h9', ['l', 'l', 'l', 'l', 'l', 'l', 'l', 'l', 'l', 'h'], 8], ['h-from-3', ['l', 'l', 'l', 'h', 'h', 'h'], 0]];
for (const [tag, keys, ci] of HLH) {
  motionC(`MO-HL-${tag}`, `p1; ${keys.join('')} -> charIndex ${ci}`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, `${keys.join('')} charIndex`);
      return { actual: `ci=${s.cursor.charIndex}` };
    });
}
motionC('MO-HL-h-at-line-start', 'Vim h at column 0 stays on the same line/char 0 (p1)',
  'boot; click p1; h', async () => {
    await boot(); await anchorAt('#p1');
    const before = await state();
    await kb('h');
    const s = await state();
    eq(s.cursor.lineIndex, before.cursor.lineIndex, 'line unchanged');
    eq(s.cursor.charIndex, 0, 'charIndex stays 0');
    return { actual: `line=${s.cursor.lineIndex} ci=${s.cursor.charIndex}` };
  });
motionC('MO-HL-l-at-line-end', 'Vim l at last column stays on the line (p1)',
  'boot; click p1; $; l', async () => {
    await boot(); await anchorAt('#p1'); await kb('$');
    const before = await state();
    await kb('l');
    const s = await state();
    eq(s.cursor.lineIndex, before.cursor.lineIndex, 'line unchanged');
    eq(s.cursor.charIndex, P1.length - 1, 'charIndex stays last');
    return { actual: `line=${s.cursor.lineIndex} ci=${s.cursor.charIndex} (P1 has ${P1.length} chars)` };
  });
motionC('MO-HL-l-at-p2-end', 'Vim l at end of p2 stays on p2', 'boot; click p2; $; l', async () => {
  await boot(); await anchorAt('#p2'); await kb('$');
  const before = await state();
  await kb('l');
  const s = await state();
  eq(s.cursor.lineIndex, before.cursor.lineIndex, 'line unchanged');
  eq(s.cursor.charIndex, P2.length - 1, 'charIndex stays last');
  return { actual: `line=${s.cursor.lineIndex} ci=${s.cursor.charIndex} (P2 len ${P2.length})` };
});
// j/k
const JK_START = [['j1', ['j'], 'menu one', 2], ['j2', ['j', 'j'], 'menu two', 3], ['j3', ['j', 'j', 'j'], 'menu three', 5]];
for (const [tag, keys, text, line] of JK_START) {
  motionC(`MO-JK-${tag}`, `boot; ${keys.join('')} -> sidebar line ${line} (${text})`,
    `boot; ${keys.join(' ')}`, async () => {
      await boot(); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.text, text, 'line text');
      eq(s.cursor.lineIndex, line, 'line index');
      ok(s.cursor.rect.x < 240, 'stays in sidebar column', s.cursor.rect.x);
      return { actual: `line=${s.cursor.lineIndex} text=${JSON.stringify(s.cursor.text)} x=${s.cursor.rect.x}` };
    });
}
motionC('MO-JK-4j', 'four j presses advance four indexed rows', 'boot; j j j j', async () => {
  await boot();
  let prev = await state();
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    await kb('j');
    const s = await state();
    seen.push({ line: s.cursor.lineIndex, text: s.cursor.text });
    ok(s.cursor.lineIndex > prev.cursor.lineIndex, 'line index increases', `${prev.cursor.lineIndex}->${s.cursor.lineIndex}`);
    prev = s;
  }
  return { actual: seen.map((x) => `${x.line}:${x.text}`).join(' | ') };
});
const JK_P1 = [
  ['j', ['j'], P2], ['2j', ['2', 'j'], null], ['3j', ['3', 'j'], null],
  ['4j', ['4', 'j'], null], ['9j', ['9', 'j'], null],
  ['j-k', ['j', 'k'], P1],
];
for (const [tag, keys, text] of JK_P1) {
  motionC(`MO-JK-P1-${tag}`, `p1; ${keys.join('')} -> expected line text (${text || 'next indexed rows'})`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1');
      const before = await state();
      await kbSeq(keys);
      const s = await state();
      if (text) eq(s.cursor.text, text, 'line text');
      if (tag === '2j') eq(s.cursor.lineIndex, before.cursor.lineIndex + 2, '2j line delta');
      if (tag === '3j') {
        eq(s.cursor.lineIndex, before.cursor.lineIndex + 3, '3j line delta');
        eq(s.cursor.text, 'tempor', 'third row is wrapped p3 tail');
      }
      if (tag === '4j') ok(s.cursor.lineIndex >= before.cursor.lineIndex + 4, '4j advances at least four rows', s.cursor.lineIndex);
      if (tag === '9j') ok(s.cursor.lineIndex > before.cursor.lineIndex + 5, '9j advances deep',
        `${before.cursor.lineIndex}->${s.cursor.lineIndex}`);
      if (tag !== 'j-k') ok(s.cursor.lineIndex !== before.cursor.lineIndex, 'cursor moved lines', `${before.cursor.lineIndex}->${s.cursor.lineIndex}`);
      return { actual: `line=${s.cursor.lineIndex} text=${JSON.stringify(s.cursor.text.slice(0, 40))}` };
    });
}
motionC('MO-JK-3j-matches-jjj', '3j is exactly three j presses', 'boot; click p1; 3j vs jjj', async () => {
  await boot(); await anchorAt('#p1'); await kb('3'); await kb('j');
  const counted = await state();
  await boot(); await anchorAt('#p1'); await kbSeq(['j', 'j', 'j']);
  const repeated = await state();
  eq({ line: counted.cursor.lineIndex, abs: counted.cursor.absIndex },
    { line: repeated.cursor.lineIndex, abs: repeated.cursor.absIndex }, 'counted vs repeated');
  return { actual: `both line=${counted.cursor.lineIndex} abs=${counted.cursor.absIndex}` };
});
motionC('MO-JK-desiredX', 'j preserves horizontal column after l moves', 'boot; click p1; l l l l l; j', async () => {
  await boot(); await anchorAt('#p1');
  await kbSeq(['l', 'l', 'l', 'l', 'l']);
  const before = await state();
  await kb('j');
  const s = await state();
  ok(Math.abs((s.cursor.rect.x + s.cursor.rect.width / 2) - (before.cursor.rect.x + before.cursor.rect.width / 2)) < 14,
    'cursor center x preserved within 14px',
    `${before.cursor.rect.x} -> ${s.cursor.rect.x}`);
  return { actual: `x ${before.cursor.rect.x}->${s.cursor.rect.x}` };
});
motionC('MO-JK-cross-column-h1', 'j from h1 never lands in the sidebar column', 'boot; click h1; j', async () => {
  await boot();
  await page.locator('h1').click({ position: { x: 8, y: 16 } });
  await waitState((s) => s.cursor.text.includes('vim flash fixture'), 3000, 'h1 cursor');
  const before = await state();
  await kb('j');
  const s = await state();
  ok(s.cursor.rect.x >= 240, 'x >= 240 after j', s.cursor.rect.x);
  ok(!/sidebar|menu /.test(s.cursor.text), 'not sidebar text', s.cursor.text);
  return { actual: `x=${s.cursor.rect.x} text=${JSON.stringify(s.cursor.text.slice(0, 30))}` };
});
motionC('MO-JK-bottom-edge', 'j at document end does not crash or land on control chars', 'boot; G; j j j', async () => {
  await boot(); await kb('G', 300);
  await kbSeq(['j', 'j', 'j']);
  const s = await state();
  ok(!/[\u0000-\u001f\u007f]/.test(s.cursor.char), 'cursor not on control char', JSON.stringify(s.cursor.char));
  ok(s.cursor.rect.x >= 0 && s.cursor.rect.x <= 1280, 'cursor on screen', JSON.stringify(s.cursor.rect));
  return { actual: `line=${s.cursor.lineIndex}/${s.index.lines - 1} char=${JSON.stringify(s.cursor.char)}` };
});
motionC('MO-JK-top-edge', 'k at top does not crash or move above line 0', 'boot; gg; k', async () => {
  await boot(); await kb('g'); await kb('g', 200); await kb('k');
  const s = await state();
  eq(s.cursor.lineIndex, 0, 'line 0');
  return { actual: `line=${s.cursor.lineIndex} text=${JSON.stringify(s.cursor.text)}` };
});
// w / b / W / B
const WORDS = [
  ['w1', ['w'], 6], ['w2', ['w', 'w'], 11], ['w3', ['w', 'w', 'w'], 17],
  ['w4', ['w', 'w', 'w', 'w'], 23], ['w5', ['w', 'w', 'w', 'w', 'w'], 31],
  ['2w', ['2', 'w'], 11], ['3w', ['3', 'w'], 17], ['9w', ['9', 'w'], 51],
  ['b-from-31', ['w', 'w', 'w', 'w', 'w', 'b'], 23],
  ['b2', ['w', 'w', 'w', 'w', 'w', 'b', 'b'], 17],
  ['b3', ['w', 'w', 'w', 'w', 'w', 'b', 'b', 'b'], 11],
  ['b4', ['w', 'w', 'w', 'w', 'w', 'b', 'b', 'b', 'b'], 6],
  ['W1', ['W'], 6], ['2W', ['2', 'W'], 11], ['B1', ['W', 'B'], 0],
];
for (const [tag, keys, ci] of WORDS) {
  motionC(`MO-W-${tag}`, `p1 start; ${keys.join('')} -> charIndex ${ci} (${P1[ci]})`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, `${keys.join('')} charIndex`);
      eq(s.cursor.char, P1[ci], 'cursor char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
motionC('MO-W-last-word', 'w on the last word moves to the next line start (Vim)', 'boot; click p1; 9w; w', async () => {
  await boot(); await anchorAt('#p1'); await kb('9'); await kb('w'); await kb('w');
  const s = await state();
  eq(s.cursor.charIndex, 0, 'next line start');
  eq(s.cursor.text, P2, 'next paragraph');
  return { actual: `ci=${s.cursor.charIndex} line=${JSON.stringify(s.cursor.text)}` };
});
const PH_W = [
  ['w-foo-to-dash', ['w'], 3, '-'], ['w-dash-to-bar', ['w', 'w'], 4, 'b'],
  ['W-foo-to-qux', ['W'], 12, 'q'], ['W-qux-to-zap', ['W', 'W'], 16, 'z'],
  ['b-zap-to-qux', ['W', 'W', 'b'], 12, 'q'], ['B-zap-to-qux', ['W', 'W', 'B'], 12, 'q'],
];
for (const [tag, keys, ci, ch] of PH_W) {
  motionC(`MO-W-PH-${tag}`, `p-hyphen; ${keys.join('')} -> ${ch}@${ci} (punctuation runs)`,
    `boot; click p-hyphen; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p-hyphen'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      eq(s.cursor.char, ch, 'char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
const PS_W = [
  ['w-Alpha-to-one', ['w'], 6, 'o'], ['W-Alpha-to-one', ['W'], 6, 'o'],
  ['w-two-to-period', ['w', 'w'], 9, '.'], ['b-Beta-to-one', ['w', 'w', 'b'], 6, 'o'],
  ['b-one-to-Alpha', ['w', 'w', 'b', 'b'], 0, 'A'], ['B-from-Beta', ['w', 'w', 'B'], 6, 'o'],
];
for (const [tag, keys, ci, ch] of PS_W) {
  motionC(`MO-W-PS-${tag}`, `p-sent; ${keys.join('')} -> ${ch}@${ci}`,
    `boot; click p-sent; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p-sent'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      eq(s.cursor.char, ch, 'char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
// e / E / ge / gE
const P1_E = [
  ['e1', ['e'], 4, 'a'], ['e2', ['e', 'e'], 9, 'a'], ['e3', ['e', 'e', 'e'], 15, 'a'],
  ['2e', ['2', 'e'], 9, 'a'], ['3e', ['3', 'e'], 15, 'a'],
  ['e-from-1', ['l', 'e'], 4, 'a'],
  ['e-last', ['9', 'w', 'e'], 55, 'a'],
];
for (const [tag, keys, ci, ch] of P1_E) {
  motionC(`MO-E-${tag}`, `p1; ${keys.join('')} -> ${ch}@${ci} (word end)`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      eq(s.cursor.char, ch, 'char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
const PH_E = [
  ['e-foo-end', ['e'], 2, 'o'], ['E-big-word-end', ['E'], 10, 'z'],
  ['E-qux-end', ['W', 'E'], 14, 'x'], ['E-zap-end', ['W', 'W', 'E'], 18, 'p'],
  ['ge-from-qux', ['W', 'g', 'e'], 10, 'z'], ['ge-twice', ['W', 'g', 'e', 'g', 'e'], 7, '-'],
  ['gE-from-qux', ['W', 'g', 'E'], 10, 'z'],
];
for (const [tag, keys, ci, ch] of PH_E) {
  motionC(`MO-E-PH-${tag}`, `p-hyphen; ${keys.join(' ')} -> ${ch}@${ci}`,
    `boot; click p-hyphen; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p-hyphen'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      eq(s.cursor.char, ch, 'char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
const P2_E = [
  ['e1', ['e'], 4, 'h'], ['e2', ['e', 'e'], 12, 's'], ['e3', ['e', 'e', 'e'], 17, 'e'],
  ['3e', ['3', 'e'], 17, 'e'], ['E-once', ['E'], 4, 'h'], ['E-twice', ['E', 'E'], 12, 's'], ['E-thrice', ['E', 'E', 'E'], 18, '.'],
];
for (const [tag, keys, ci, ch] of P2_E) {
  motionC(`MO-E-P2-${tag}`, `p2; ${keys.join(' ')} -> ${ch}@${ci}`,
    `boot; click p2; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p2'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      eq(s.cursor.char, ch, 'char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
// line edges
const EDGE_P1 = [
  ['dollar', ['$'], 55], ['zero', ['$', '0'], 0], ['caret', ['$', '^'], 0],
  ['g_', ['$', 'g', '_'], 55], ['0-from-mid', ['l', 'l', 'l', '0'], 0],
  ['dollar-twice', ['$', '$'], 55], ['2dollar', ['2', '$'], 44],
];
for (const [tag, keys, ci] of EDGE_P1) {
  motionC(`MO-EDGE-P1-${tag}`, `p1; ${keys.join(' ')} -> charIndex ${ci}`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
const PRE_EDGE = [['caret', ['^'], 4], ['g_', ['g', '_'], 37], ['dollar', ['$'], 41], ['zero', ['^', '0'], 0]];
for (const [tag, keys, ci] of PRE_EDGE) {
  motionC(`MO-EDGE-PRE-${tag}`, `pre1; ${keys.join(' ')} -> charIndex ${ci}`,
    `boot; click pre1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#pre1'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      return { actual: `ci=${s.cursor.charIndex} text=${JSON.stringify(s.cursor.text)}` };
    });
}
motionC('MO-EDGE-P2-dollar', 'p2 $ -> last char (period) at index 44', 'boot; click p2; $', async () => {
  await boot(); await anchorAt('#p2'); await kb('$');
  const s = await state();
  eq(s.cursor.charIndex, 44, 'charIndex');
  eq(s.cursor.char, '.', 'char');
  return { actual: `ci=${s.cursor.charIndex}` };
});
// gg / G / counts
const GG = [
  ['G-last', ['G'], null], ['5G', ['5', 'G'], 4], ['1G', ['1', 'G'], 0],
  ['9G', ['9', 'G'], 8], ['2gg', ['2', 'g', 'g'], 1], ['999G', ['9', '9', '9', 'G'], 21],
];
for (const [tag, keys, line] of GG) {
  motionC(`MO-GG-${tag}`, `boot; ${keys.join('')} -> line ${line === null ? 'last' : line}`,
    `boot; ${keys.join(' ')}`, async () => {
      await boot(); await kbSeq(keys, 40);
      const s = await state();
      if (line === null) eq(s.cursor.lineIndex, s.index.lines - 1, 'last line');
      else eq(s.cursor.lineIndex, line, 'line index');
      ok(s.cursor.text.length > 0, 'non-empty line', JSON.stringify(s.cursor.text));
      return { actual: `line=${s.cursor.lineIndex}/${s.index.lines - 1} text=${JSON.stringify(s.cursor.text.slice(0, 24))}` };
    });
}
motionC('MO-GG-G-scroll-bottom', 'G scrolls to document bottom and lands on last indexed line', 'boot; G', async () => {
  await boot(); await kb('G', 350);
  const s = await state();
  const y = await page.evaluate(() => scrollY);
  const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  eq(s.cursor.lineIndex, s.index.lines - 1, 'last line');
  ok(Math.abs(y - max) <= 10, `scrollY near max ${max}`, y);
  return { actual: `line=${s.cursor.lineIndex} scrollY=${y}/${max}` };
});
motionC('MO-GG-roundtrip', 'G then gg returns to line 0 and scroll top', 'boot; G; g g', async () => {
  await boot(); await kb('G', 300); await kbSeq(['g', 'g'], 300);
  const s = await state();
  const y = await page.evaluate(() => scrollY);
  eq(s.cursor.lineIndex, 0, 'line 0');
  eq(y, 0, 'scrollY 0');
  return { actual: `line=${s.cursor.lineIndex} scrollY=${y}` };
});
motionC('MO-GG-3G', '3G jumps to indexed line 2 (menu one)', 'boot; 3G', async () => {
  await boot(); await kb('3'); await kb('G', 200);
  const s = await state();
  eq(s.cursor.lineIndex, 2, 'line index');
  eq(s.cursor.text, 'menu one', 'line text');
  return { actual: `line=${s.cursor.lineIndex} text=${JSON.stringify(s.cursor.text)}` };
});
// H / M / L
const HML = [['H', (s) => s.cursor.rect.y < 120], ['M', (s) => Math.abs(s.cursor.rect.y + s.cursor.rect.height / 2 - 360) < 200], ['L', (s) => s.cursor.rect.y > 580]];
for (const [tag, pred] of HML) {
  motionC(`MO-HML-${tag}`, `${tag} moves to the ${tag === 'H' ? 'top' : tag === 'M' ? 'middle' : 'bottom'} of the viewport`,
    `boot; ${tag}`, async () => {
      await boot(); await kb(tag, 120);
      const s = await state();
      ok(pred(s), `${tag} screen position`, JSON.stringify(s.cursor.rect));
      return { actual: `y=${s.cursor.rect.y} text=${JSON.stringify(s.cursor.text.slice(0, 24))}` };
    });
}
motionC('MO-HML-after-scroll', 'H/M/L work after clicking and scrolling to p-sent', 'boot; click p-sent; M; H; L', async () => {
  await boot(); await anchorAt('#p-sent');
  await kb('M');
  const m = await state();
  ok(Math.abs(m.cursor.rect.y + m.cursor.rect.height / 2 - 360) < 220, 'M near center', JSON.stringify(m.cursor.rect));
  await kb('H');
  const h = await state();
  ok(h.cursor.rect.y < 130, 'H near top', h.cursor.rect.y);
  await kb('L');
  const l = await state();
  ok(l.cursor.rect.y > 560, 'L near bottom', l.cursor.rect.y);
  return { actual: `M.y=${m.cursor.rect.y} H.y=${h.cursor.rect.y} L.y=${l.cursor.rect.y}` };
});
motionC('MO-HML-count-ignored', '2H behaves like H', 'boot; 2H', async () => {
  await boot(); await kb('2'); await kb('H', 100);
  const s = await state();
  ok(s.cursor.rect.y < 130, 'H position', s.cursor.rect.y);
  return { actual: `y=${s.cursor.rect.y}` };
});
// f / F / t / T / ; / ,
const FIND = [
  ['fa', ['f', 'a'], 4], ['2fa', ['2', 'f', 'a'], 9], ['3fa', ['3', 'f', 'a'], 12],
  ['fa-semi', ['f', 'a', ';'], 9], ['fa-semi-semi', ['f', 'a', ';', ';'], 12],
  ['fa-semi-comma', ['f', 'a', ';', ','], 4], ['2semi', ['f', 'a', '2', ';'], 12],
  ['Fa', ['$', 'F', 'a'], 52], ['ta', ['t', 'a'], 3], ['2ta', ['2', 't', 'a'], 8],
  ['Ta', ['$', 'T', 'a'], 53], ['te', ['t', 'e'], 6],
];
for (const [tag, keys, ci] of FIND) {
  motionC(`MO-FIND-${tag}`, `p1; ${keys.join(' ')} -> charIndex ${ci}`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
const FIND_P2 = [['fl', ['f', 'l'], 1], ['2fl', ['2', 'f', 'l'], 21], ['fh', ['f', 'h'], 4], ['tn', ['t', 'n'], 29], ['Fn', ['$', 'F', 'n'], 35]];
for (const [tag, keys, ci] of FIND_P2) {
  motionC(`MO-FIND-P2-${tag}`, `p2; ${keys.join(' ')} -> charIndex ${ci}`,
    `boot; click p2; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p2'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
motionC('MO-FIND-no-match', 'f q with no q on p1 leaves cursor unchanged and clears pending', 'boot; click p1; f q', async () => {
  await boot(); await anchorAt('#p1');
  await kb('f'); await kb('q');
  const s = await state();
  eq(s.cursor.charIndex, 0, 'unchanged');
  eq(s.pending, '', 'pending cleared');
  return { actual: `ci=${s.cursor.charIndex} pending=${JSON.stringify(s.pending)}` };
});
motionC('MO-FIND-prefix-escape', 'f then Escape cancels the prefix without moving', 'boot; click p1; f; Escape', async () => {
  await boot(); await anchorAt('#p1');
  await kb('f'); const mid = await state();
  eq(mid.pending, 'f', 'f is pending');
  await kb('Escape');
  const s = await state();
  eq(s.pending, '', 'pending cleared');
  eq(s.cursor.charIndex, 0, 'cursor unchanged');
  return { actual: `ci=${s.cursor.charIndex} pending=${JSON.stringify(s.pending)}` };
});
// %
const PCT = [
  ['paren-close', ['%'], 11, ')'], ['paren-roundtrip', ['%', '%'], 0, '('],
  ['bracket-close', ['f', '[', '%'], 25, ']'], ['bracket-roundtrip', ['f', '[', '%', '%'], 13, '['],
  ['brace-close', ['f', '{', '%'], 40, '}'], ['brace-roundtrip', ['f', '{', '%', '%'], 27, '{'],
  ['inside-paren', ['l', '%'], 0, '('], ['close-to-open', ['f', ')', '%'], 0, '('],
];
for (const [tag, keys, ci, ch] of PCT) {
  motionC(`MO-PCT-${tag}`, `p-brackets; ${keys.join(' ')} -> ${ch}@${ci}`,
    `boot; click p-brackets; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p-brackets'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      eq(s.cursor.char, ch, 'char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
motionC('MO-PCT-no-bracket', '% on p1 leaves cursor unchanged', 'boot; click p1; %', async () => {
  await boot(); await anchorAt('#p1'); await kb('%');
  const s = await state();
  eq(s.cursor.charIndex, 0, 'unchanged');
  return { actual: `ci=${s.cursor.charIndex}` };
});
// paragraphs / sentences
const BLOCK = [
  ['p-hyphen-}', ['}'], 'Alpha one. Beta two! Gamma three? Delta four.'],
  ['p-hyphen-}}', ['}', '}'], '(alpha beta) [gamma delta] {epsilon zeta}'],
  ['p-hyphen-}-{', ['}', '{'], 'foo-bar-baz qux zap'],
  ['p1-}', ['}'], 'flash appears here. flash again. final flash.'],
];
for (const [tag, keys, text] of BLOCK) {
  const sel = tag.startsWith('p1') ? '#p1' : '#p-hyphen';
  motionC(`MO-BLOCK-${tag}`, `${sel}; ${keys.join(' ')} -> ${text}`,
    `boot; click ${sel}; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt(sel); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.text, text, 'line text');
      return { actual: `line=${s.cursor.lineIndex} text=${JSON.stringify(s.cursor.text)}` };
    });
}
const SENT = [
  [')', 11, 'B'], ['))', 21, 'G'], [')))', 34, 'D'],
  ['))(', 11, 'B'], ['2)', 21, 'G'],
];
for (const [tag, ci, ch] of SENT) {
  const keys = tag.split('').filter((c) => c === ')' || c === '(');
  if (tag === '2)') keys.unshift('2');
  motionC(`MO-SENT-${tag}`, `p-sent; ${tag} -> ${ch}@${ci}`,
    `boot; click p-sent; ${tag}`, async () => {
      await boot(); await anchorAt('#p-sent'); await kbSeq(keys);
      const s = await state();
      eq(s.cursor.charIndex, ci, 'charIndex');
      eq(s.cursor.char, ch, 'char');
      return { actual: `ci=${s.cursor.charIndex} char=${JSON.stringify(s.cursor.char)}` };
    });
}
motionC('MO-SENT-(first', '( at first sentence leaves cursor unchanged', 'boot; click p-sent; (', async () => {
  await boot(); await anchorAt('#p-sent'); await kb('(');
  const s = await state();
  eq(s.cursor.charIndex, 0, 'unchanged');
  return { actual: `ci=${s.cursor.charIndex}` };
});
// * # n N
motionC('MO-SEARCH-star-n-N', '* from first flash -> second, n -> third, N -> second', 'boot; click p2; *; n; N', async () => {
  await boot(); await anchorAt('#p2');
  await kb('*', 120); let s = await state(); eq(s.cursor.charIndex, 20, '* target');
  await kb('n', 120); s = await state(); eq(s.cursor.charIndex, 39, 'n target');
  await kb('N', 120); s = await state(); eq(s.cursor.charIndex, 20, 'N target');
  eq(s.lastSearch.text.toLowerCase(), 'flash', 'lastSearch');
  return { actual: `ci ${s.cursor.charIndex}, lastSearch=${s.lastSearch.text}` };
});
motionC('MO-SEARCH-hash', '# from second flash goes to first', 'boot; click p2; *; #', async () => {
  await boot(); await anchorAt('#p2');
  await kb('*', 100); await kb('#', 100);
  const s = await state();
  eq(s.cursor.charIndex, 0, 'first flash');
  return { actual: `ci=${s.cursor.charIndex}` };
});
motionC('MO-SEARCH-star-single', '* on a unique visible word stays but records lastSearch', 'boot; click p1; *', async () => {
  await boot(); await anchorAt('#p1');
  await kb('*', 120);
  const s = await state();
  eq(s.cursor.charIndex, 0, 'unchanged');
  eq(s.lastSearch?.text, 'alpha', 'lastSearch alpha');
  return { actual: `ci=${s.cursor.charIndex} search=${JSON.stringify(s.lastSearch)}` };
});
motionC('MO-SEARCH-n-after-flash', 'n after a flash jump repeats the literal query', 'boot; s; flash; label; n', async () => {
  await boot();
  await enterFlash();
  await insertText('flash');
  const fs = await waitState((s) => s.flash?.query === 'flash' && s.flash.hints.length >= 2, 3000, 'flash query');
  await jumpHint(fs.flash.hints[0]);
  const a = await state();
  await kb('n', 150);
  const b = await state();
  eq(b.lastSearch?.text, 'flash', 'lastSearch flash');
  ok(b.cursor.absIndex !== a.cursor.absIndex, 'n moved', `${a.cursor.absIndex}->${b.cursor.absIndex}`);
  return { actual: `abs ${a.cursor.absIndex}->${b.cursor.absIndex}` };
});
motionC('MO-SEARCH-2n', '2n counts twice and wraps to the first match', 'boot; click p2; *; 2n', async () => {
  await boot(); await anchorAt('#p2');
  await kb('*', 100); await kb('2'); await kb('n', 120);
  const s = await state();
  ok(s.cursor.text.toLowerCase().includes('flash') || s.cursor.charIndex === 0, 'lands on flash',
    JSON.stringify(s.cursor));
  return { actual: `ci=${s.cursor.charIndex}` };
});
// marks
motionC('MO-MARK-quote-backtick', "m a, G, 'a returns to line start, `a returns to exact char",
  "boot; click p1; 2w; m a; G; ' a; ` a", async () => {
    await boot(); await anchorAt('#p1');
    await kbSeq(['w', 'w']);
    const marked = await state();
    eq(marked.cursor.charIndex, 11, 'marked char');
    await kbSeq(['m', 'a']);
    await kb('G', 300);
    await kb("'"); await kb('a', 250);
    let s = await state();
    eq(s.cursor.charIndex, 0, "linewise mark charIndex");
    ok(s.cursor.text === P1, 'linewise mark line', s.cursor.text);
    await kb('`'); await kb('a', 250);
    s = await state();
    eq(s.cursor.charIndex, 11, 'exact mark charIndex');
    eq(s.marks >= 1, true, 'mark stored');
    return { actual: `linewise ci=0, exact ci=${s.cursor.charIndex}` };
  });
motionC('MO-MARK-two-marks', "m a on p1, m b on p2, 'a and 'b restore each line", "boot; click p1; m a; click p2; m b; G; ' a; ' b", async () => {
  await boot(); await anchorAt('#p1'); await kbSeq(['m', 'a']);
  await anchorAt('#p2'); await kbSeq(['m', 'b']);
  await kb('G', 250);
  await kb("'"); await kb('a', 250);
  let s = await state(); eq(s.cursor.text, P1, "'a line");
  await kb("'"); await kb('b', 250);
  s = await state(); eq(s.cursor.text, P2, "'b line");
  return { actual: `'a -> p1, 'b -> p2` };
});
motionC('MO-MARK-unset', "'z with no mark is a no-op", "boot; click p1; ' z", async () => {
  await boot(); await anchorAt('#p1');
  const before = await state();
  await kb("'"); await kb('z', 100);
  const s = await state();
  eq(s.cursor.absIndex, before.cursor.absIndex, 'cursor unchanged');
  eq(s.marks, 0, 'no marks stored');
  return { actual: `abs=${s.cursor.absIndex} marks=${s.marks}` };
});
motionC('MO-MARK-overwrite', 'remarking the same name moves the mark', "boot; click p1; m a; l l; m a; G; ` a", async () => {
  await boot(); await anchorAt('#p1');
  await kbSeq(['m', 'a', 'l', 'l', 'm', 'a']);
  await kb('G', 250);
  await kb('`'); await kb('a', 250);
  const s = await state();
  eq(s.cursor.charIndex, 2, 'mark overwritten to ci 2');
  return { actual: `ci=${s.cursor.charIndex}` };
});
// Ctrl+o / Ctrl+i
motionC('MO-JUMP-ctrl-o-i', 'Ctrl+o and Ctrl+i round-trip after G', 'boot; click p1; G; Ctrl+o; Ctrl+i', async () => {
  await boot(); await anchorAt('#p1'); await kb('G', 250);
  await kb('Control+o', 250);
  let s = await state(); eq(s.cursor.text, P1, 'back to p1');
  await kb('Control+i', 250);
  s = await state(); eq(s.cursor.lineIndex, s.index.lines - 1, 'forward to last line');
  return { actual: `line=${s.cursor.lineIndex}` };
});
motionC('MO-JUMP-empty-back', 'Ctrl+o with empty history is a no-op', 'boot; Ctrl+o', async () => {
  await boot();
  const before = await state();
  await kb('Control+o', 150);
  const s = await state();
  eq(s.cursor.absIndex, before.cursor.absIndex, 'unchanged');
  return { actual: `abs=${s.cursor.absIndex}` };
});
motionC('MO-JUMP-empty-forward', 'Ctrl+i with empty forward history is a no-op', 'boot; Ctrl+i', async () => {
  await boot();
  const before = await state();
  await kb('Control+i', 150);
  const s = await state();
  eq(s.cursor.absIndex, before.cursor.absIndex, 'unchanged');
  return { actual: `abs=${s.cursor.absIndex}` };
});
motionC('MO-JUMP-panel', 'gJ shows the jump panel and gJ hides it', 'boot; g J; g J', async () => {
  await boot();
  await kb('g'); await kb('J', 120);
  let s = await state();
  eq(s.jumpList.visible, true, 'panel visible');
  await kb('g'); await kb('J', 120);
  s = await state();
  eq(s.jumpList.visible, false, 'panel hidden');
  return { actual: `visible toggled true->false` };
});
motionC('MO-JUMP-panel-entries', 'jump panel lists the previous location text after Ctrl+o', 'boot; click p1; G; Ctrl+o; gJ', async () => {
  await boot(); await anchorAt('#p1'); await kb('G', 250); await kb('Control+o', 250); await kb('Control+i', 250);
  await kb('g'); await kb('J', 150);
  const s = await state();
  eq(s.jumpList.visible, true, 'visible');
  ok(s.jumpList.back.length + s.jumpList.forward.length >= 1, 'has entries', JSON.stringify(s.jumpList));
  const text = await page.evaluate(() =>
    document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('jump-panel')?.textContent || '');
  ok(text.includes('alpha beta'), 'panel contains p1 text', text.slice(0, 120));
  return { actual: `entries=${s.jumpList.back.length + s.jumpList.forward.length}` };
});
// zz / zt / zb
const Z = [['zz', ['z', 'z'], (y) => Math.abs(y - 360) < 100], ['zt', ['z', 't'], (y) => y < 100], ['zb', ['z', 'b'], (y) => y > 600]];
for (const [tag, keys, pred] of Z) {
  motionC(`MO-Z-${tag}`, `p-sent; ${tag} places cursor ${tag} of viewport`,
    `boot; click p-sent; ${tag}`, async () => {
      await boot(); await anchorAt('#p-sent'); await kbSeq(keys, 60);
      await page.waitForTimeout(320);
      const s = await state();
      const cy = s.cursor.rect.y + s.cursor.rect.height / 2;
      ok(pred(cy), `${tag} y position`, cy);
      return { actual: `y=${Math.round(cy)}` };
    });
}
// visual
motionC('MO-VIS-enter-extend', 'v enters visual, lll selects 4 chars on p1', 'boot; click p1; v; l l l', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kbSeq(['l', 'l', 'l']);
  const s = await state();
  eq(s.mode, 'visual', 'mode');
  eq(s.visual.span, 4, 'span');
  eq(s.visual.selectedText, 'alph', 'selected text');
  return { actual: `mode=${s.mode} span=${s.visual.span} text=${JSON.stringify(s.visual.selectedText)}` };
});
motionC('MO-VIS-copy', 'visual y copies the selection and returns to normal', 'boot; click p1; v; lll; y', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kbSeq(['l', 'l', 'l']); await kb('y', 150);
  const s = await state();
  eq(s.mode, 'normal', 'mode normal');
  const clip = await clipboard();
  eq(clip, 'alph', 'clipboard');
  return { actual: `clipboard=${JSON.stringify(clip)}` };
});
motionC('MO-VIS-toggle-v', 'v twice exits visual without moving', 'boot; click p1; v; v', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kb('v');
  const s = await state();
  eq(s.mode, 'normal', 'mode normal');
  eq(s.visual, null, 'no selection');
  return { actual: `mode=${s.mode}` };
});
motionC('MO-VIS-line', 'V enters visual-line; j selects two whole lines', 'boot; click p1; V; j', async () => {
  await boot(); await anchorAt('#p1');
  await kb('V'); await kb('j', 80);
  const s = await state();
  eq(s.mode, 'visual-line', 'mode');
  eq(s.visual.linewise, true, 'linewise');
  eq(s.visual.selectedText, `${P1}\n${P2}`, 'selected text');
  return { actual: `span=${s.visual.span} text=${JSON.stringify(s.visual.selectedText.slice(0, 30))}` };
});
motionC('MO-VIS-line-copy', 'V + y copies full lines', 'boot; click p1; V; y', async () => {
  await boot(); await anchorAt('#p1');
  await kb('V'); await kb('y', 150);
  const clip = await clipboard();
  eq(clip, P1, 'clipboard full line');
  return { actual: `clipboard=${JSON.stringify(clip)}` };
});
motionC('MO-VIS-swap-o', 'o swaps anchor and cursor in visual mode', 'boot; click p1; v; l l; o', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kbSeq(['l', 'l']);
  const before = await state();
  const anchor = before.visual.anchorAbs;
  const cur = before.cursor.absIndex;
  await kb('o');
  const after = await state();
  eq(after.visual.anchorAbs, cur, 'anchor becomes cursor');
  eq(after.cursor.absIndex, anchor, 'cursor becomes anchor');
  return { actual: `anchor ${anchor}->${after.visual.anchorAbs}, cursor ${cur}->${after.cursor.absIndex}` };
});
motionC('MO-VIS-escape', 'Escape exits visual and clears the selection', 'boot; click p1; v; l l; Escape', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kbSeq(['l', 'l']); await kb('Escape', 80);
  const s = await state();
  eq(s.mode, 'normal', 'mode');
  eq(s.visual, null, 'selection cleared');
  return { actual: `mode=${s.mode}` };
});
motionC('MO-VIS-w', 'v then w extends selection to the next word start', 'boot; click p1; v; w', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kb('w');
  const s = await state();
  eq(s.mode, 'visual', 'mode');
  eq(s.visual.span, 7, 'span 0..6');
  eq(s.visual.selectedText, 'alpha b', 'selected text');
  return { actual: `span=${s.visual.span} text=${JSON.stringify(s.visual.selectedText)}` };
});
motionC('MO-VIS-count', '2l in visual mode selects anchor plus two chars', 'boot; click p1; v; 2l', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kb('2'); await kb('l');
  const s = await state();
  eq(s.visual.span, 3, 'span');
  eq(s.visual.selectedText, 'alp', 'text');
  return { actual: `span=${s.visual.span}` };
});
motionC('MO-VIS-line-to-char', 'V then v switches to characterwise visual', 'boot; click p1; V; v; l', async () => {
  await boot(); await anchorAt('#p1');
  await kb('V'); await kb('v'); await kb('l');
  const s = await state();
  eq(s.mode, 'visual', 'mode visual');
  eq(s.visual.linewise, false, 'not linewise');
  return { actual: `mode=${s.mode} span=${s.visual.span}` };
});
motionC('MO-VIS-Y-line-copy', 'Y in normal mode copies the whole line', 'boot; click p1; Y', async () => {
  await boot(); await anchorAt('#p1'); await kb('Y', 150);
  const clip = await clipboard();
  eq(clip, P1, 'clipboard');
  const s = await state();
  eq(s.mode, 'normal', 'stays normal');
  return { actual: `clipboard=${JSON.stringify(clip)}` };
});
motionC('MO-VIS-flash-return', 'visual s flashes and returns to the same visual selection on Escape',
  'boot; click p1; v; l l; s; Escape', async () => {
    await boot(); await anchorAt('#p1');
    await kb('v'); await kbSeq(['l', 'l']);
    const before = await state();
    await kb('s'); await waitState((s) => s.mode === 'flash', 2500, 'visual flash');
    let s = await state();
    eq(s.flash.returnMode, 'visual', 'returnMode');
    await kb('Escape', 120);
    s = await state();
    eq(s.mode, 'visual', 'back to visual');
    eq(s.visual.anchorAbs, before.visual.anchorAbs, 'anchor preserved');
    eq(s.visual.span, before.visual.span, 'span preserved');
    return { actual: `mode=${s.mode} span=${s.visual.span}` };
  });
motionC('MO-VIS-flash-extend', 'visual flash jump extends selection to the match', 'boot; click p1; v; s; gamma; label; y', async () => {
  await boot(); await anchorAt('#p1');
  await kb('v'); await kb('l'); await kb('l');
  const before = await state();
  await enterFlash();
  await insertText('gamma');
  const fs = await waitState((s) => s.flash?.query === 'gamma' && s.flash.hints.length >= 1, 3000, 'gamma');
  await jumpHint(fs.flash.hints[0]);
  const s = await state();
  eq(s.mode, 'visual', 'still visual');
  eq(s.visual.anchorAbs, before.visual.anchorAbs, 'anchor preserved');
  ok(s.visual.span > before.visual.span, 'selection extended', `${before.visual.span}->${s.visual.span}`);
  ok(s.cursor.text.includes('gamma'), 'cursor on gamma', s.cursor.text);
  return { actual: `span ${before.visual.span}->${s.visual.span}` };
});
motionC('MO-VIS-line-flash', 'visual-line s flashes and returns linewise', 'boot; click p1; V; s; fla; Escape', async () => {
  await boot(); await anchorAt('#p1');
  await kb('V');
  await kb('s'); await waitState((s) => s.mode === 'flash', 2500, 'line flash');
  let s = await state();
  eq(s.flash.returnMode, 'visual-line', 'returnMode visual-line');
  await insertText('fla');
  await kb('Escape', 100);
  s = await state();
  eq(s.mode, 'visual-line', 'back to visual-line');
  return { actual: `returnMode=${s.mode}` };
});
// counts / pending
const COUNT = [
  ['2-pending', ['2'], '2', 0], ['20l', ['2', '0', 'l'], '', 20],
  ['2j', ['2', 'j'], '', null], ['0-motion', ['l', '0'], '', 0],
  ['2q-clears', ['2', 'q'], '', 0], ['1l', ['1', 'l'], '', 1],
];
for (const [tag, keys, pending, ci] of COUNT) {
  motionC(`MO-COUNT-${tag}`, `p1; ${keys.join(' ')} -> pending ${JSON.stringify(pending)}${ci !== null ? ', ci ' + ci : ''}`,
    `boot; click p1; ${keys.join(' ')}`, async () => {
      await boot(); await anchorAt('#p1');
      const before = await state();
      await kbSeq(keys);
      const s = await state();
      eq(s.pending, pending, 'pending');
      if (ci !== null) eq(s.cursor.charIndex, ci, 'charIndex');
      if (tag === '2j') eq(s.cursor.lineIndex, before.cursor.lineIndex + 2, '2j line delta');
      return { actual: `pending=${JSON.stringify(s.pending)} ci=${s.cursor.charIndex} line=${s.cursor.lineIndex}` };
    });
}
for (const prefix of ['g', 'f', 'z', 'm', "'", '`']) {
  motionC(`MO-PENDING-${prefix === "'" ? 'quote' : prefix === '`' ? 'backtick' : prefix}-escape`,
    `${prefix} then Escape clears the pending prefix without moving`,
    `boot; click p1; ${prefix}; Escape`, async () => {
      await boot(); await anchorAt('#p1');
      const before = await state();
      await kb(prefix);
      const mid = await state();
      eq(mid.pending, prefix, 'prefix pending');
      await kb('Escape');
      const s = await state();
      eq(s.pending, '', 'pending cleared');
      eq(s.cursor.absIndex, before.cursor.absIndex, 'cursor unchanged');
      return { actual: `pending cleared, abs=${s.cursor.absIndex}` };
    });
}
motionC('MO-PENDING-count-invalid', 'a count followed by a non-countable motion is cancelled', 'boot; click p1; 5 q', async () => {
  await boot(); await anchorAt('#p1');
  await kb('5'); await kb('q');
  const s = await state();
  eq(s.pending, '', 'pending cleared');
  eq(s.cursor.charIndex, 0, 'cursor unchanged');
  return { actual: `ci=${s.cursor.charIndex}` };
});

// (flash, scroll/modal/input, IME appended below)

// ================================================================ 3. FLASH
function slug(text) {
  return text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'blank';
}
async function assertFlashShape(s, q, info, { exactHints = true, label = '' } = {}) {
  eq(s.mode, 'flash', `${label} mode flash`);
  ok(s.flash, `${label} flash state present`, 'null');
  eq(s.flash.query, q, `${label} query`);
  eq(s.flash.matchCount, info.count, `${label} matchCount`);
  if (exactHints) eq(s.flash.hints.length, info.hints, `${label} hint count`);
  else ok(Math.abs(s.flash.hints.length - info.hints) <= 1, `${label} hint count within 1 of oracle`,
    `${s.flash.hints.length} vs ${info.hints}`);
  const labels = s.flash.hints.map((h) => h.label);
  eq(new Set(labels).size, labels.length, `${label} hint labels unique`);
  for (const h of s.flash.hints) {
    ok(LABELS.includes(h.label), `${label} label from flash whitelist`, h.label);
    ok(h.text === q || h.text.toLowerCase() === q.toLowerCase(), `${label} hint text matches query`,
      JSON.stringify(h.text));
    ok(h.targetRect.x >= -70 && h.targetRect.x <= 1350 && h.targetRect.y >= -60 && h.targetRect.y <= 780,
      `${label} hint target near viewport`, JSON.stringify(h.targetRect));
    eq(h.labelRect.width, 16, `${label} label width`);
    eq(h.labelRect.height, 16, `${label} label height`);
  }
  const cont = new Set(Array.from(info.cs ? info.cont : info.cont.toLowerCase()));
  for (const h of s.flash.hints) {
    const candidate = info.cs ? h.label : h.label.toLowerCase();
    ok(!cont.has(candidate), `${label} label not a query continuation`, `label=${h.label} cont=${info.cont}`);
  }
  const badges = await visibleHintCount();
  eq(badges, s.flash.hints.length, `${label} visible hint badges`);
  const pill = await pillText();
  ok(pill.includes(`${info.count} match`), `${label} pill has match count`, JSON.stringify(pill));
  ok(pill.includes(q), `${label} pill has query`, JSON.stringify(pill));
  return s;
}

const SINGLE_QUERIES = Array.from('abcdefghijklmnopqrstuvwxyz');
const MULTI_QUERIES = ['fl', 'fla', 'flas', 'flash', 'final', 'alpha', 'beta', 'gamma',
  'zz', 'ALPHA', 'Flash', '.', ' ', 'th', 'the', 'e '];
const PREFIX_QUERIES = ['al', 'alp', 'alph', 'alphab', 'be', 'bet', 'ga', 'gam', 'de', 'del',
  'ep', 'eps', 'ze', 'zet', 'et', 'eta', 'io', 'iot', 'ka', 'kap', 'vi', 'vim', 'fixt',
  'fixture', 'fin', 'app', 'her', 'aga', 'ome', 'ond'];
let qIndex = 0;
for (const q of [...SINGLE_QUERIES, ...MULTI_QUERIES, ...PREFIX_QUERIES]) {
  qIndex += 1;
  const exactHints = q.length > 1;
  C('flash', `FL-Q-${String(qIndex).padStart(2, '0')}-${slug(q)}`,
    `boot; s; query ${JSON.stringify(q)} -> oracle matches/hints, labels, badges, pill`,
    `boot; s; insertText ${JSON.stringify(q)}`,
    async () => {
      const { s, info } = await runQueryCase(q);
      await assertFlashShape(s, q, info, { exactHints, label: 'query' });
      return { actual: `mode=flash query=${JSON.stringify(q)} matches=${info.count} hints=${info.hints} labels=${s.flash.hints.map((h) => h.label).join('')}` };
    });
}
const ANCHORED_QUERIES = [
  ['alpha', '#p1', 1, null],
  ['alpha beta', '#p1', 1, null],
  ['flash', '#p2', 4, null],
  ['again', '#p2', 1, null],
  ['click link', '#p-click', 1, null],
  ['click button', '#p-click', 1, null],
  ['indented line', '#pre1', 1, null],
  ['trailing spaces', '#pre1', 1, null],
  ['플', '#p-ko', 2, null],
  ['플래', '#p-ko', 2, null],
  ['플래시', '#p-ko', 2, null],
  ['한글', '#p-ko', 1, null],
  ['검색', '#p-ko', 1, null],
  ['점프', '#p-ko', 1, null],
  ['모달 alpha', null, 0, null],
];
let anchorIndex = 0;
for (const [q, anchor, expected, root] of ANCHORED_QUERIES) {
  anchorIndex += 1;
  C('flash', `FL-ANCHOR-${String(anchorIndex).padStart(2, '0')}-${slug(q)}`,
    `anchor ${anchor || 'boot'}; query ${JSON.stringify(q)} -> matches ${expected}`,
    `boot; ${anchor ? 'click ' + anchor + '; ' : ''}s; insertText ${JSON.stringify(q)}`,
    async () => {
      const { s, info } = await runQueryCase(q, { anchor, root });
      eq(info.count, expected, 'oracle agrees with written expectation');
      await assertFlashShape(s, q, info, { exactHints: true, label: 'anchored' });
      return { actual: `matches=${s.flash.matchCount} hints=${s.flash.hints.length}` };
    });
}
// Modal-scoped queries (indexer root = dialog).
const MODAL_QUERIES = [['modal', 3], ['alpha', 1], ['modal alpha', 1], ['close modal', 1], ['test modal', 1], ['gamma delta', 1]];
for (const [q, expected] of MODAL_QUERIES) {
  C('flash', `FL-MODAL-${slug(q)}`,
    `open modal; query ${JSON.stringify(q)} asks only the modal root -> ${expected}`,
    `boot; open modal; s; insertText ${JSON.stringify(q)}`,
    async () => {
      const { s, info } = await runQueryCase(q, { modal: true, root: '#test-modal' });
      eq(info.count, expected, 'oracle modal count');
      await assertFlashShape(s, q, info, { exactHints: true, label: 'modal' });
      eq(s.modal.open, true, 'modal still open');
      return { actual: `matches=${s.flash.matchCount} hints=${s.flash.hints.length} modal=${s.modal.id}` };
    });
}
// Scroll-box scoping / clipped rows.
for (const [q, expected] of [['tree row 3 alpha', 1], ['tree row 20 alpha', 0], ['tree row 1 alpha', 1], ['tree row 40 alpha', 0]]) {
  C('flash', `FL-BOX-${slug(q)}`,
    `scroll box row 3 visible; query ${JSON.stringify(q)} -> ${expected} (clipped rows excluded)`,
    `boot; reveal scroll box; click row 3; s; insertText ${JSON.stringify(q)}`,
    async () => {
      const { s, info } = await runQueryCase(q, { box: 3 });
      eq(info.count, expected, 'oracle clipped-row count');
      await assertFlashShape(s, q, info, { exactHints: true, label: 'box' });
      const winY = await page.evaluate(() => scrollY);
      eq(winY, 0, 'window scroll unchanged');
      return { actual: `matches=${s.flash.matchCount} hints=${s.flash.hints.length} oracle=${info.count}` };
    });
}
// Label jumps.
async function jumpAssert(hintIndex = 0, expectChar = null) {
  await boot();
  await enterFlash();
  const s0 = await state();
  await insertText('flash');
  const fs = await waitState((s) => s.flash?.query === 'flash' && s.flash.hints.length >= 2, 3000, 'flash hints');
  const hint = fs.flash.hints[hintIndex];
  const target = hint.targetRect;
  await kb(hint.label);
  const s = await waitState((s) => s.mode === 'normal' && !s.flash, 3500, 'label jump');
  eq(s.lastSearch?.text, 'flash', 'lastSearch records query');
  ok(s.cursor.text.toLowerCase().includes('flash'), 'cursor line contains flash', s.cursor.text);
  if (expectChar) eq(s.cursor.char, expectChar, 'cursor char');
  ok(Math.abs(s.cursor.rect.x - target.x) <= 12, 'cursor x at target', `${s.cursor.rect.x} vs ${target.x}`);
  ok(Math.abs(s.cursor.rect.y - target.y) <= 12, 'cursor y at target', `${s.cursor.rect.y} vs ${target.y}`);
  eq(await visibleHintCount(), 0, 'hint badges hidden after jump');
  return { s, target, hint, s0 };
}
C('flash', 'FL-JUMP-flash-hint0', 'flash query: first hint label jumps to its anchor word start and hides badges',
  'boot; s; flash; press first hint label', async () => {
    const { s, target } = await jumpAssert(0, 'f');
    return { actual: `cursor=${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} rect=${JSON.stringify(s.cursor.rect)} target=${JSON.stringify(target)}` };
  });
C('flash', 'FL-JUMP-flash-hint1', 'flash query: second hint label also jumps correctly',
  'boot; s; flash; press second hint label', async () => {
    const { s } = await jumpAssert(1, 'f');
    return { actual: `cursor=${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} line=${JSON.stringify(s.cursor.text)}` };
  });
const SINGLE_JUMPS = [
  ['final', 'f', 1], ['alpha', 'a', 1], ['gamma', 'g', 1], ['zeta', 'z', 1],
  ['theta', 't', 1], ['fixture', 'f', 1],
];
for (const [q, ch, hintIndex] of SINGLE_JUMPS) {
  C('flash', `FL-JUMP-${slug(q)}`, `query ${q}: one hint, label jumps to ${ch}, badges hidden`,
    `boot; s; insertText ${q}; press hint label`, async () => {
      await boot();
      await enterFlash();
      await insertText(q);
      const fs = await waitState((s) => s.flash?.query === q && s.flash.hints.length === hintIndex, 3000, q);
      const hint = fs.flash.hints[0];
      await kb(hint.label);
      const s = await waitState((s) => s.mode === 'normal' && !s.flash, 3000, 'jump');
      eq(s.cursor.char, ch, 'cursor char');
      ok(Math.abs(s.cursor.rect.x - hint.targetRect.x) <= 12, 'x target', `${s.cursor.rect.x} vs ${hint.targetRect.x}`);
      ok(Math.abs(s.cursor.rect.y - hint.targetRect.y) <= 12, 'y target', `${s.cursor.rect.y} vs ${hint.targetRect.y}`);
      eq(await visibleHintCount(), 0, 'badges hidden');
      return { actual: `cursor=${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} line=${JSON.stringify(s.cursor.text.slice(0, 40))}` };
    });
}
C('flash', 'FL-JUMP-anchor-word', 'query lash anchors the hint on f of flash; jump lands on f',
  'boot; s; insertText lash; press hint label', async () => {
    await boot(); await enterFlash(); await insertText('lash');
    const fs = await waitState((s) => s.flash?.query === 'lash' && s.flash.hints.length >= 1, 3000, 'lash');
    eq(fs.flash.hints[0].text, 'lash', 'hint text');
    await kb(fs.flash.hints[0].label);
    const s = await waitState((s) => s.mode === 'normal', 3000, 'lash jump');
    eq(s.cursor.char, 'f', 'anchor char f');
    return { actual: `cursor=${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}` };
  });
C('flash', 'FL-JUMP-pre', 'query indented line on pre jumps to the word start', 'boot; click pre1; s; indented line; label', async () => {
  await boot(); await anchorAt('#pre1');
  await enterFlash(); await insertText('indented line');
  const fs = await waitState((s) => s.flash?.query === 'indented line' && s.flash.hints.length === 1, 3000, 'pre query');
  await kb(fs.flash.hints[0].label);
  const s = await waitState((s) => s.mode === 'normal', 3000, 'pre jump');
  eq(s.cursor.char, 'i', 'cursor char i');
  ok(s.cursor.charIndex === 4, 'word start at index 4', s.cursor.charIndex);
  return { actual: `ci=${s.cursor.charIndex}` };
});
C('flash', 'FL-JUMP-korean', 'Korean query 플래시 jumps to the first 플래시', 'boot; click p-ko; s; insertText 플래시; label', async () => {
  await boot(); await anchorAt('#p-ko');
  await enterFlash(); await insertText('플래시');
  const fs = await waitState((s) => s.flash?.query === '플래시' && s.flash.hints.length === 2, 3000, 'ko');
  await kb(fs.flash.hints[0].label);
  const s = await waitState((s) => s.mode === 'normal', 3000, 'ko jump');
  eq(s.cursor.char, '플', 'cursor char');
  ok(s.cursor.text.includes('플래시'), 'line', s.cursor.text);
  return { actual: `cursor=${JSON.stringify(s.cursor.char)} line=${JSON.stringify(s.cursor.text)}` };
});
C('flash', 'FL-JUMP-modal', 'modal query modal alpha jumps inside the modal', 'boot; open modal; s; modal alpha; label', async () => {
  await boot(); await openModal();
  await enterFlash(); await insertText('modal alpha');
  const fs = await waitState((s) => s.flash?.query === 'modal alpha' && s.flash.hints.length === 1, 3000, 'modal q');
  await kb(fs.flash.hints[0].label);
  const s = await waitState((s) => s.mode === 'normal', 3000, 'modal jump');
  ok(s.cursor.text.includes('modal alpha'), 'cursor in modal paragraph', s.cursor.text);
  eq(s.modal.open, true, 'modal still open');
  return { actual: `line=${JSON.stringify(s.cursor.text)} modal=${s.modal.open}` };
});
C('flash', 'FL-JUMP-link-enter', 'flash to a link then Enter clicks it without navigating', 'boot; click p-click; s; click link; label; Enter', async () => {
  await boot(); await anchorAt('#p-click');
  await enterFlash(); await insertText('click link');
  const fs = await waitState((s) => s.flash?.query === 'click link' && s.flash.hints.length === 1, 3000, 'link q');
  await kb(fs.flash.hints[0].label);
  await waitState((s) => s.mode === 'normal', 3000, 'link jump');
  await page.evaluate(() => { window.__clicks = []; });
  const hash0 = await page.evaluate(() => location.hash);
  await kb('Enter', 200);
  const clicks = await page.evaluate(() => window.__clicks);
  ok(clicks.includes('link'), 'link clicked', JSON.stringify(clicks));
  eq(await page.evaluate(() => location.hash), hash0, 'no hash navigation');
  return { actual: `clicks=${JSON.stringify(clicks)}` };
});
C('flash', 'FL-JUMP-button-enter', 'flash to a button then Enter clicks it', 'boot; click p-click; s; click button; label; Enter', async () => {
  await boot(); await anchorAt('#p-click');
  await enterFlash(); await insertText('click button');
  const fs = await waitState((s) => s.flash?.query === 'click button' && s.flash.hints.length >= 1, 3000, 'button q');
  await kb(fs.flash.hints[0].label);
  await waitState((s) => s.mode === 'normal', 3000, 'button jump');
  await page.evaluate(() => { window.__clicks = []; });
  await kb('Enter', 200);
  const clicks = await page.evaluate(() => window.__clicks);
  ok(clicks.includes('button'), 'button clicked', JSON.stringify(clicks));
  return { actual: `clicks=${JSON.stringify(clicks)}` };
});
// Enter = nearest match (anchor between the two flash tokens).
C('flash', 'FL-ENTER-nearest', 'Enter jumps to the nearest flash match, not the first', 'boot; click p2; 26l; s; flash; Enter', async () => {
  await boot(); await anchorAt('#p2');
  await kbSeq(Array(26).fill('l'));
  const anchorState = await state();
  ok(anchorState.cursor.charIndex >= 25 && anchorState.cursor.charIndex <= 32,
    'anchor sits in the again/final gap', anchorState.cursor.charIndex);
  await enterFlash(); await insertText('flash');
  await waitState((s) => s.flash?.query === 'flash' && s.flash.matchCount === 4, 3000, 'flash q');
  await kb('Enter', 200);
  const s = await waitState((s) => s.mode === 'normal', 3000, 'enter nearest');
  eq(s.cursor.charIndex, 20, 'nearest match index 20');
  return { actual: `anchor ci=${anchorState.cursor.charIndex}, enter -> ci=${s.cursor.charIndex}` };
});
C('flash', 'FL-ENTER-single', 'Enter with one match jumps to it', 'boot; s; final; Enter', async () => {
  await boot(); await enterFlash(); await insertText('final');
  await waitState((s) => s.flash?.query === 'final' && s.flash.matchCount === 1, 2500, 'final');
  await kb('Enter', 150);
  const s = await waitState((s) => s.mode === 'normal', 2500, 'single enter');
  eq(s.cursor.charIndex, 33, 'final index');
  eq(s.cursor.char, 'f', 'char');
  return { actual: `ci=${s.cursor.charIndex}` };
});
C('flash', 'FL-ENTER-no-match', 'Enter with zero matches stays in flash', 'boot; s; zzz; Enter', async () => {
  await boot(); await enterFlash(); await insertText('zzz');
  await waitState((s) => s.flash?.query === 'zzz', 2500, 'zzz');
  const before = await state();
  await kb('Enter', 150);
  const s = await state();
  eq(s.mode, 'flash', 'still flash');
  eq(s.cursor.absIndex, before.cursor.absIndex, 'cursor unchanged');
  return { actual: `mode=${s.mode} query=${JSON.stringify(s.flash.query)}` };
});
C('flash', 'FL-ESCAPE', 'Escape exits flash with no query residue and returns focus to the sink',
  'boot; s; insertText fla; Escape', async () => {
    await boot(); await enterFlash(); await insertText('fla');
    await kb('Escape', 120);
    const s = await waitState((s) => s.mode === 'normal' && !s.flash, 2500, 'escape');
    const value = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('flash-input').value);
    eq(value, '', 'flash input cleared');
    eq(await activeEl(), 'shadow:flash-input', 'sink focused');
    eq(await visibleHintCount(), 0, 'badges hidden');
    return { actual: `mode=${s.mode} input=${JSON.stringify(value)}` };
  });
C('flash', 'FL-REENTRY-empty', 's after Escape starts with an empty query', 'boot; s; fla; Escape; s', async () => {
  await boot(); await enterFlash(); await insertText('fla'); await kb('Escape', 100);
  await enterFlash();
  const s = await state();
  eq(s.flash.query, '', 'empty query');
  eq(s.flash.matchCount, 0, 'no matches');
  eq(s.flash.hints.length, 0, 'no hints');
  return { actual: `query=${JSON.stringify(s.flash.query)}` };
});
C('flash', 'FL-RESET-after-jump', 'after a label jump, s re-enters with an empty query', 'boot; s; final; label; s', async () => {
  await boot(); await enterFlash(); await insertText('final');
  const fs = await waitState((s) => s.flash?.query === 'final' && s.flash.hints.length === 1, 2500, 'final');
  await kb(fs.flash.hints[0].label);
  await waitState((s) => s.mode === 'normal', 2500, 'jump');
  await enterFlash();
  const s = await state();
  eq(s.flash.query, '', 'query reset');
  return { actual: `query=${JSON.stringify(s.flash.query)}` };
});
C('flash', 'FL-BACKSPACE-edit', 'Backspace shortens the flash query and updates matches',
  'boot; s; insertText fla; Backspace; Backspace', async () => {
    await boot(); await enterFlash(); await insertText('fla');
    await kb('Backspace', 120);
    let s = await state();
    eq(s.flash.query, 'fl', 'query fl');
    eq(s.flash.matchCount, 4, 'fl matches');
    await kb('Backspace', 120);
    s = await state();
    eq(s.flash.query, 'f', 'query f');
    eq(s.flash.matchCount, 9, 'f matches');
    return { actual: `query=${JSON.stringify(s.flash.query)} matches=${s.flash.matchCount}` };
  });
C('flash', 'FL-BACKSPACE-to-empty', 'Backspace from a one-char query exits flash', 'boot; s; f; Backspace', async () => {
  await boot(); await enterFlash(); await page.waitForTimeout(480); await insertText('f');
  await kb('Backspace', 140);
  const s = await waitState((s) => s.mode === 'normal' && !s.flash, 2500, 'backspace exit');
  return { actual: `mode=${s.mode}` };
});
C('flash', 'FL-NOMATCH-BACKSPACE', 'no-match query zzz backspaces to z which matches',
  'boot; s; zzz; Backspace; Backspace', async () => {
    await boot(); await enterFlash(); await insertText('zzz');
    let s = await state(); eq(s.flash.matchCount, 0, 'zzz none');
    await kb('Backspace', 100); s = await state(); eq(s.flash.query, 'zz', 'zz'); eq(s.flash.matchCount, 0, 'zz none');
    await kb('Backspace', 100); s = await state(); eq(s.flash.query, 'z', 'z'); eq(s.flash.matchCount, 1, 'z one');
    return { actual: `z query matches=${s.flash.matchCount}` };
  });
C('flash', 'FL-SLASH-entry', '/ enters flash like s', 'boot; /; insertText fla', async () => {
  await boot(); await kb('/');
  const s0 = await waitState((s) => s.mode === 'flash', 2500, 'slash flash');
  await insertText('fla');
  const s = await state();
  eq(s.flash.query, 'fla', 'query');
  eq(s.flash.matchCount, 4, 'matches');
  return { actual: `query=${JSON.stringify(s.flash.query)} matches=${s.flash.matchCount}` };
});
C('flash', 'FL-MAX-45', 'flash query is capped at 40 chars', 'boot; s; insertText 45 x', async () => {
  await boot(); await enterFlash(); await insertText('x'.repeat(45));
  const s = await waitState((s) => s.flash && s.flash.query.length === 40, 3000, 'max query');
  eq(s.flash.query, 'x'.repeat(40), 'capped value');
  return { actual: `len=${s.flash.query.length}` };
});
C('flash', 'FL-MAX-40', 'a 40-char query is preserved', 'boot; s; insertText 40 x', async () => {
  await boot(); await enterFlash(); await insertText('x'.repeat(40));
  const s = await waitState((s) => s.flash && s.flash.query.length === 40, 3000, '40 query');
  eq(s.flash.query, 'x'.repeat(40), 'value');
  return { actual: `len=${s.flash.query.length}` };
});
C('flash', 'FL-CASE-upper', 'uppercase ALPHA is case-sensitive and finds nothing', 'boot; s; ALPHA', async () => {
  await boot(); await enterFlash(); await insertText('ALPHA');
  const s = await state();
  eq(s.flash.query, 'ALPHA', 'query');
  eq(s.flash.matchCount, 0, 'no uppercase ALPHA');
  return { actual: `matches=${s.flash.matchCount}` };
});
C('flash', 'FL-CASE-lower', 'lowercase alpha is case-insensitive and finds one', 'boot; s; alpha', async () => {
  await boot(); await enterFlash(); await insertText('alpha');
  const s = await state();
  eq(s.flash.matchCount, 1, 'one alpha');
  return { actual: `matches=${s.flash.matchCount}` };
});
C('flash', 'FL-TRAILING-space', 'query "flash " includes the trailing space', 'boot; s; insertText "flash "', async () => {
  const { s, info } = await runQueryCase('flash ');
  await assertFlashShape(s, 'flash ', info, { exactHints: true, label: 'trailing' });
  return { actual: `matches=${s.flash.matchCount}` };
});
C('flash', 'FL-PREFIX-type', 'typing flash one key at a time reaches query flash without a premature jump',
  'boot; s; type f l a s h', async () => {
    await boot(); await enterFlash(); await typeFlash('flash', true);
    const s = await waitState((s) => s.flash?.query === 'flash', 3000, 'typed flash');
    eq(s.flash.matchCount, 4, 'matches');
    eq(s.flash.hints.length, 4, 'hints');
    return { actual: `query=${JSON.stringify(s.flash.query)} matches=${s.flash.matchCount}` };
  });
C('flash', 'FL-PREFIX-fla-type', 'typing fla one key at a time reaches query fla', 'boot; s; type f l a', async () => {
  await boot(); await enterFlash(); await typeFlash('fla', true);
  const s = await waitState((s) => s.flash?.query === 'fla', 3000, 'typed fla');
  eq(s.flash.matchCount, 4, 'matches');
  return { actual: `query=${JSON.stringify(s.flash.query)} matches=${s.flash.matchCount}` };
});
C('flash', 'FL-LABEL-no-continuation-s', 'query fla never labels a match with s (would extend to flash)',
  'boot; s; fla', async () => {
    await boot(); await enterFlash(); await insertText('fla');
    const s = await waitState((s) => s.flash?.query === 'fla', 2500, 'fla');
    ok(!s.flash.hints.some((h) => h.label === 's'), 'no s label', s.flash.hints.map((h) => h.label).join(''));
    return { actual: `labels=${s.flash.hints.map((h) => h.label).join('')}` };
  });
C('flash', 'FL-LABEL-no-continuation-a', 'query fl never labels with a', 'boot; s; fl', async () => {
  await boot(); await enterFlash(); await insertText('fl');
  const s = await waitState((s) => s.flash?.query === 'fl', 2500, 'fl');
  ok(!s.flash.hints.some((h) => h.label === 'a'), 'no a label', s.flash.hints.map((h) => h.label).join(''));
  return { actual: `labels=${s.flash.hints.map((h) => h.label).join('')}` };
});
C('flash', 'FL-NOMATCH-pill', 'no-match query shows 0 matches in the pill', 'boot; s; zz', async () => {
  await boot(); await enterFlash(); await insertText('zz');
  const s = await state();
  eq(s.flash.matchCount, 0, 'matches');
  const pill = await pillText();
  ok(pill.includes('0 matches'), 'pill 0 matches', JSON.stringify(pill));
  eq(s.flash.hints.length, 0, 'no hints');
  return { actual: `pill=${JSON.stringify(pill)}` };
});
C('flash', 'FL-HINTS-hidden-after-escape', 'Escape hides all hint badges', 'boot; s; fla; Escape', async () => {
  await boot(); await enterFlash(); await insertText('fla');
  await kb('Escape', 100);
  eq(await visibleHintCount(), 0, 'no badges');
  return { actual: 'badges=0' };
});
C('flash', 'FL-VISUAL-returnmode', 'visual flash records returnMode visual', 'boot; click p1; v; l; s', async () => {
  await boot(); await anchorAt('#p1'); await kb('v'); await kb('l');
  await enterFlash();
  const s = await state();
  eq(s.flash.returnMode, 'visual', 'returnMode');
  return { actual: `returnMode=${s.flash.returnMode}` };
});
C('flash', 'FL-VISUAL-LINE-returnmode', 'visual-line flash records returnMode visual-line', 'boot; click p1; V; s', async () => {
  await boot(); await anchorAt('#p1'); await kb('V');
  await enterFlash();
  const s = await state();
  eq(s.flash.returnMode, 'visual-line', 'returnMode');
  return { actual: `returnMode=${s.flash.returnMode}` };
});
C('flash', 'FL-NORMAL-returnmode', 'normal flash records returnMode normal', 'boot; s', async () => {
  await boot(); await enterFlash();
  const s = await state();
  eq(s.flash.returnMode, 'normal', 'returnMode');
  return { actual: `returnMode=${s.flash.returnMode}` };
});
C('flash', 'FL-HINT-labels-distinct-26', 'a broad query caps hints at the 52-label flash whitelist', 'boot; s; e', async () => {
  await boot(); await enterFlash(); await insertText('e');
  const s = await state();
  ok(s.flash.hints.length <= 52, 'at most 52 hints', s.flash.hints.length);
  const labels = s.flash.hints.map((h) => h.label);
  eq(new Set(labels).size, labels.length, 'unique labels');
  return { actual: `hints=${s.flash.hints.length}` };
});

// ================================================================ 4. SCROLL / MODAL / INPUT
async function boxStart(row = 3) {
  await boot();
  await setupScrollBox();
  return clickScrollRow(row);
}
const BOX_CASES = [
  ['Ctrl-d', ['Control+d'], 'box scrollTop +~99, window fixed, cursor row 7', async () => {
    await boxStart(3);
    const t0 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const y0 = await page.evaluate(() => scrollY);
    await kb('Control+d', 380);
    const t1 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const y1 = await page.evaluate(() => scrollY);
    const s = await state();
    ok(t1 - t0 > 60, 'box scrolled down', `${t0}->${t1}`);
    eq(y1, y0, 'window scroll fixed');
    ok(s.cursor.text.includes('tree row 7'), 'cursor reanchored to row 7', s.cursor.text);
    ok(s.cursor.rect.x > 900 && s.cursor.rect.y >= 0 && s.cursor.rect.y < 220, 'cursor inside box', JSON.stringify(s.cursor.rect));
    return { actual: `box ${t0}->${t1}, window ${y0}->${y1}, ${s.cursor.text}` };
  }],
  ['Ctrl-u', ['Control+d', 'Control+u'], 'box returns to row 3', async () => {
    await boxStart(3);
    const t0 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    await kb('Control+d', 320); await kb('Control+u', 380);
    const t1 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const s = await state();
    ok(Math.abs(t1 - t0) < 20, 'box back to start', `${t0}->${t1}`);
    ok(s.cursor.text.includes('tree row 3'), 'cursor row 3', s.cursor.text);
    return { actual: `box ${t0}->${t1}, ${s.cursor.text}` };
  }],
  ['Ctrl-f', ['Control+f'], 'box scrolls a full box page', async () => {
    await boxStart(3);
    const y0 = await page.evaluate(() => scrollY);
    await kb('Control+f', 420);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const y1 = await page.evaluate(() => scrollY);
    const s = await state();
    ok(t > 100, 'box scrolled', t);
    eq(y1, y0, 'window fixed');
    ok(s.cursor.rect.x > 900, 'cursor inside box', s.cursor.rect.x);
    return { actual: `box scrollTop=${t}, ${s.cursor.text}` };
  }],
  ['Ctrl-b', ['Control+f', 'Control+b'], 'box returns after full-page back', async () => {
    await boxStart(3);
    await kb('Control+f', 360); await kb('Control+b', 420);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const s = await state();
    ok(t < 20, 'box at top', t);
    ok(s.cursor.text.includes('tree row 3') || s.cursor.text.includes('tree row 4'), 'cursor near row 3', s.cursor.text);
    return { actual: `box scrollTop=${t}, ${s.cursor.text}` };
  }],
  ['Ctrl-e', ['Control+e'], 'box scrolls one row and keeps the cursor character', async () => {
    await boxStart(3);
    const b = await state();
    await kb('Control+e', 320);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const s = await state();
    eq(t, 24, 'one row scroll');
    eq(s.cursor.char, b.cursor.char, 'cursor char preserved');
    ok(s.cursor.text.includes('tree row 3'), 'row 3 still', s.cursor.text);
    return { actual: `scrollTop=${t}, char=${JSON.stringify(s.cursor.char)}` };
  }],
  ['Ctrl-y', ['Control+e', 'Control+y'], 'Ctrl+y undoes the one-row scroll', async () => {
    await boxStart(3);
    await kb('Control+e', 280); await kb('Control+y', 320);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    eq(t, 0, 'scrollTop 0');
    return { actual: `scrollTop=${t}` };
  }],
  ['Space', ['Space'], 'Space scrolls the focused box, not the window', async () => {
    await boxStart(3);
    await kb('Space', 400);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const y = await page.evaluate(() => scrollY);
    ok(t > 100, 'box scrolled', t);
    eq(y, 0, 'window fixed');
    return { actual: `box=${t} window=${y}` };
  }],
  ['Shift-Space', ['Space', 'Shift+Space'], 'Shift+Space scrolls the box back', async () => {
    await boxStart(3);
    await kb('Space', 350);
    const t1 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    await kb('Shift+Space', 380);
    const t2 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    eq(t2, 0, 'box back to top');
    return { actual: `box ${t1}->${t2}` };
  }],
  ['zz', ['z', 'z'], 'zz centers the box cursor row', async () => {
    await boxStart(20);
    await kb('z'); await kb('z', 120); await page.waitForTimeout(320);
    const s = await state();
    const cy = s.cursor.rect.y + s.cursor.rect.height / 2;
    ok(Math.abs(cy - 108) < 70, 'near box center y~108', cy);
    return { actual: `y=${Math.round(cy)} ${s.cursor.text}` };
  }],
  ['zt', ['z', 't'], 'zt puts the box cursor near the top', async () => {
    await boxStart(20);
    await kb('z'); await kb('t', 120); await page.waitForTimeout(320);
    const s = await state();
    ok(s.cursor.rect.y < 55, 'y < 55', s.cursor.rect.y);
    return { actual: `y=${s.cursor.rect.y}` };
  }],
  ['zb', ['z', 'b'], 'zb puts the box cursor near the bottom', async () => {
    await boxStart(20);
    await kb('z'); await kb('b', 120); await page.waitForTimeout(320);
    const s = await state();
    ok(s.cursor.rect.y > 155, 'y > 155', s.cursor.rect.y);
    return { actual: `y=${s.cursor.rect.y}` };
  }],
  ['H', ['H'], 'H goes to the top row of the box', async () => {
    await boxStart(20);
    await kb('H', 120);
    const s = await state();
    ok(s.cursor.rect.y < 55, 'top of box', s.cursor.rect.y);
    return { actual: `y=${s.cursor.rect.y} ${s.cursor.text}` };
  }],
  ['M', ['M'], 'M goes to the middle row of the box', async () => {
    await boxStart(20);
    await kb('M', 120);
    const s = await state();
    const cy = s.cursor.rect.y + s.cursor.rect.height / 2;
    ok(Math.abs(cy - 108) < 70, 'middle of box', cy);
    return { actual: `y=${Math.round(cy)} ${s.cursor.text}` };
  }],
  ['L', ['L'], 'L goes to the bottom row of the box', async () => {
    await boxStart(20);
    await kb('L', 120);
    const s = await state();
    ok(s.cursor.rect.y > 150, 'bottom of box', s.cursor.rect.y);
    return { actual: `y=${s.cursor.rect.y} ${s.cursor.text}` };
  }],
  ['G', ['G'], 'G scrolls the box to its last row', async () => {
    await boxStart(3);
    await kb('G', 300);
    const s = await state();
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    ok(s.cursor.text.includes('tree row 40'), 'last row', s.cursor.text);
    ok(t > 500, 'box scrolled to bottom', t);
    return { actual: `row=${s.cursor.text} scrollTop=${t}` };
  }],
  ['gg', ['G', 'gg'], 'gg returns the box to row 1', async () => {
    await boxStart(20);
    await kb('G', 250); await kb('g'); await kb('g', 300);
    const s = await state();
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    ok(s.cursor.text.includes('tree row 1'), 'row 1', s.cursor.text);
    ok(t < 20, 'box top', t);
    return { actual: `row=${s.cursor.text} scrollTop=${t}` };
  }],
  ['j', ['j'], 'j advances one box row', async () => {
    await boxStart(3);
    await kb('j', 100);
    const s = await state();
    ok(s.cursor.text.includes('tree row 4'), 'row 4', s.cursor.text);
    return { actual: s.cursor.text };
  }],
  ['k', ['k'], 'k goes back one box row', async () => {
    await boxStart(3);
    await kb('k', 100);
    const s = await state();
    ok(s.cursor.text.includes('tree row 2'), 'row 2', s.cursor.text);
    return { actual: s.cursor.text };
  }],
  ['3j', ['3', 'j'], '3j advances three box rows', async () => {
    await boxStart(3);
    await kb('3'); await kb('j', 150);
    const s = await state();
    ok(s.cursor.text.includes('tree row 6'), 'row 6', s.cursor.text);
    return { actual: s.cursor.text };
  }],
  ['j-edge', ['G', 'j', 'j'], 'j at the last box row does not escape the box', async () => {
    await boxStart(3);
    await kb('G', 300); await kb('j', 100); await kb('j', 100);
    const s = await state();
    ok(s.cursor.rect.x > 900, 'still in box', s.cursor.rect.x);
    ok(s.cursor.text.includes('tree row 40'), 'row 40', s.cursor.text);
    return { actual: s.cursor.text };
  }],
  ['k-edge', ['g', 'g', 'k'], 'k at the first box row does not escape the box', async () => {
    await boxStart(3);
    await kb('g'); await kb('g', 300); await kb('k', 100);
    const s = await state();
    ok(s.cursor.rect.x > 900, 'still in box', s.cursor.rect.x);
    return { actual: s.cursor.text };
  }],
  ['window-fixed-j', ['j', 'j', 'j'], 'j inside the box never moves window scroll', async () => {
    await boxStart(3);
    const y0 = await page.evaluate(() => scrollY);
    await kbSeq(['j', 'j', 'j']);
    const y1 = await page.evaluate(() => scrollY);
    eq(y1, y0, 'window fixed');
    return { actual: `window=${y0}->${y1}` };
  }],
];
for (const [tag, keys, expected, run] of BOX_CASES) {
  C('scroll', `SB-${tag}`, expected, `boot; reveal scroll box; click row; ${keys.join(' ')}`, run);
}
const MODAL_CASES = [
  ['open-focus', 'modal opens, cursor lands inside, sink keeps focus', async () => {
    await boot(); await openModal();
    const s = await state();
    eq(s.mode, 'normal', 'mode');
    eq(s.modal.open, true, 'open');
    eq(s.modal.id, 'test-modal', 'id');
    eq(await activeEl(), 'shadow:flash-input', 'sink focused');
    ok(s.cursor.text.includes('modal') || s.cursor.text.includes('test modal'), 'cursor in modal text', s.cursor.text);
    const box = await page.locator('#test-modal').boundingBox();
    ok(s.cursor.rect.x >= box.x - 2 && s.cursor.rect.x <= box.x + box.width, 'cursor x inside modal', s.cursor.rect.x);
    ok(s.cursor.rect.y >= box.y - 2 && s.cursor.rect.y <= box.y + box.height, 'cursor y inside modal', s.cursor.rect.y);
    eq(await page.locator('#lazyvim-flash-host').count(), 1, 'one host');
    return { actual: `modal=${s.modal.id} cursor=${JSON.stringify(s.cursor.text)}` };
  }],
  ['j-inside', 'j moves within modal lines only', async () => {
    await boot(); await openModal();
    const before = await state();
    const box = await page.locator('#test-modal').boundingBox();
    await kb('j', 120);
    const s = await state();
    ok(s.cursor.lineIndex !== before.cursor.lineIndex, 'line changed', `${before.cursor.lineIndex}->${s.cursor.lineIndex}`);
    ok(s.cursor.rect.y >= box.y - 2 && s.cursor.rect.y <= box.y + box.height, 'still inside modal', s.cursor.rect.y);
    ok(s.cursor.text.includes('modal') || s.cursor.text.includes('alpha') || s.cursor.text.includes('beta'), 'modal text', s.cursor.text);
    return { actual: `line=${before.cursor.lineIndex}->${s.cursor.lineIndex} text=${JSON.stringify(s.cursor.text)}` };
  }],
  ['k-inside', 'j then k returns to the original modal line', async () => {
    await boot(); await openModal();
    const before = await state();
    await kb('j', 100); await kb('k', 100);
    const s = await state();
    eq(s.cursor.lineIndex, before.cursor.lineIndex, 'line restored');
    return { actual: `line=${s.cursor.lineIndex}` };
  }],
  ['input-focus-escape', 'clicking modal input then Escape returns focus to sink', async () => {
    await boot(); await openModal();
    await page.locator('#modal-input').click();
    await page.waitForTimeout(150);
    eq(await activeEl(), 'modal-input', 'input focused');
    await kb('Escape', 250);
    eq(await activeEl(), 'shadow:flash-input', 'sink focused');
    eq((await state()).mode, 'normal', 'normal mode');
    return { actual: 'focus modal-input -> sink' };
  }],
  ['input-typing', 'typing in the modal input is not intercepted', async () => {
    await boot(); await openModal();
    await page.locator('#modal-input').click();
    await page.keyboard.type('abc jj', { delay: 30 });
    await page.waitForTimeout(120);
    eq(await page.locator('#modal-input').inputValue(), 'abc jj', 'input value');
    eq((await state()).mode, 'normal', 'mode stays normal');
    return { actual: `value=${JSON.stringify(await page.locator('#modal-input').inputValue())}` };
  }],
  ['s-in-input', 's while the modal input is focused types s instead of entering flash', async () => {
    await boot(); await openModal();
    await page.locator('#modal-input').click();
    await kb('s', 100);
    const s = await state();
    eq(s.mode, 'normal', 'no flash');
    eq(await page.locator('#modal-input').inputValue(), 's', 'input got s');
    return { actual: `mode=${s.mode} value=${JSON.stringify(await page.locator('#modal-input').inputValue())}` };
  }],
  ['focus-trap-outside', 'clicking outside the modal is trapped back to the modal input', async () => {
    await boot(); await openModal();
    await page.evaluate(() => document.getElementById('text-input').focus());
    await page.waitForTimeout(250);
    eq(await activeEl(), 'modal-input', 'trap refocused input');
    await kb('Escape', 200);
    eq(await activeEl(), 'shadow:flash-input', 'Escape escapes to sink');
    return { actual: 'outside click -> modal-input -> sink' };
  }],
  ['close-button', 'flash to close modal and Enter closes it; vim resumes outside', async () => {
    await boot(); await openModal();
    await enterFlash(); await insertText('close modal');
    const fs = await waitState((s) => s.flash?.query === 'close modal' && s.flash.hints.length === 1, 3000, 'close q');
    await kb(fs.flash.hints[0].label);
    await waitState((s) => s.mode === 'normal', 2500, 'close jump');
    await kb('Enter', 250);
    const s = await waitState((s) => s.modal.open === false, 3500, 'modal closed');
    const hostParent = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').parentElement === document.documentElement);
    eq(hostParent, true, 'host back under documentElement');
    const line0 = s.cursor.lineIndex;
    await kb('j', 100);
    const s2 = await state();
    ok(s2.cursor.lineIndex !== line0, 'j works after close', `${line0}->${s2.cursor.lineIndex}`);
    return { actual: `modal.open=${s.modal.open}, j ${line0}->${s2.cursor.lineIndex}` };
  }],
  ['escape-does-not-close', 'Escape in normal mode does not close the modal', async () => {
    await boot(); await openModal();
    await kb('Escape', 150);
    const s = await state();
    eq(s.modal.open, true, 'still open');
    eq(s.mode, 'normal', 'mode normal');
    return { actual: `modal.open=${s.modal.open}` };
  }],
  ['flash-nomatch', 'flash inside modal reports no match for outside text', async () => {
    await boot(); await openModal();
    await enterFlash(); await insertText('future');
    const s = await waitState((s) => s.flash?.query === 'future', 2500, 'future');
    eq(s.flash.matchCount, 0, 'no outside matches');
    return { actual: `matches=${s.flash.matchCount}` };
  }],
  ['gi-modal', 'gi inside modal focuses an input without escaping the modal', async () => {
    await boot(); await openModal();
    await kb('g'); await kb('i', 200);
    const a = await activeEl();
    eq(a, 'modal-input', 'gi lands on modal input');
    eq((await state()).modal.open, true, 'modal open');
    return { actual: `active=${a}` };
  }],
  ['reopen', 'close and reopen modal restores modal indexing', async () => {
    await boot(); await openModal();
    await page.locator('#close-test-modal').click();
    await waitState((s) => s.modal.open === false, 2500, 'closed');
    await openModal();
    const s = await state();
    eq(s.modal.open, true, 'reopened');
    await enterFlash(); await insertText('modal alpha');
    const f = await waitState((s) => s.flash?.query === 'modal alpha' && s.flash.hints.length === 1, 3000, 'modal alpha again');
    return { actual: `modal=${s.modal.id} matches=${f.flash.matchCount}` };
  }],
];
for (const [tag, expected, run] of MODAL_CASES) {
  C('modal', `MD-${tag}`, expected, `boot; open modal; ${tag}`, run);
}
const EDITABLE_CASES = [
  ['type-input', 'typing jjjvss in #text-input is not intercepted', async () => {
    await boot();
    await page.locator('#text-input').click();
    await page.keyboard.type('jjjvss', { delay: 25 });
    eq(await page.locator('#text-input').inputValue(), 'jjjvss', 'input value');
    const s = await state();
    eq(s.mode, 'normal', 'mode');
    eq(s.flash, null, 'no flash');
    return { actual: `value=${JSON.stringify(await page.locator('#text-input').inputValue())}` };
  }],
  ['escape-input', 'Escape in #text-input blurs to sink and vim works', async () => {
    await boot();
    await page.locator('#text-input').click();
    await page.keyboard.type('abc');
    await kb('Escape', 200);
    eq(await activeEl(), 'shadow:flash-input', 'sink focused');
    const before = await state();
    await kb('l');
    const after = await state();
    eq(after.cursor.absIndex, before.cursor.absIndex + 1, 'l works');
    eq(await page.locator('#text-input').inputValue(), 'abc', 'value preserved');
    return { actual: `value=abc, l ${before.cursor.absIndex}->${after.cursor.absIndex}` };
  }],
  ['gi-first', 'gi focuses the first visible input', async () => {
    await boot(); await kb('g'); await kb('i', 200);
    eq(await activeEl(), 'text-input', 'active input');
    await page.keyboard.type('gi', { delay: 30 });
    eq(await page.locator('#text-input').inputValue(), 'gi', 'typed');
    return { actual: `active=${await activeEl()}` };
  }],
  ['gI-last', 'gI focuses the last visible input', async () => {
    await boot(); await kb('g'); await kb('I', 200);
    eq(await activeEl(), 'text-input2', 'active input');
    await page.keyboard.type('xy', { delay: 30 });
    eq(await page.locator('#text-input2').inputValue(), 'xy', 'typed');
    return { actual: `active=${await activeEl()}` };
  }],
  ['s-in-input', 's in a page input types s and does not enter flash', async () => {
    await boot();
    await page.locator('#text-input').click();
    await kb('s', 100);
    eq(await page.locator('#text-input').inputValue(), 's', 'value');
    eq((await state()).mode, 'normal', 'mode');
    return { actual: `value=${JSON.stringify(await page.locator('#text-input').inputValue())}` };
  }],
  ['count-in-input', '2j in an input types 2j and does not move the cursor', async () => {
    await boot();
    const before = await state();
    await page.locator('#text-input').click();
    await page.keyboard.type('2j', { delay: 30 });
    eq(await page.locator('#text-input').inputValue(), '2j', 'value');
    eq((await state()).cursor.absIndex, before.cursor.absIndex, 'cursor unchanged');
    return { actual: 'value=2j cursor unchanged' };
  }],
  ['ctrl-k-input', 'Ctrl+K while #text-input is focused reaches the site listener', async () => {
    await boot();
    await page.locator('#text-input').click();
    await siteListener(); await resetSiteHits();
    await kb('Control+K', 90);
    ok(Boolean(findHit(await siteHits(), 'Control+K')), 'Ctrl+K delivered', 'not delivered');
    eq(await page.locator('#text-input').inputValue(), '', 'no text inserted');
    return { actual: 'Ctrl+K delivered' };
  }],
  ['meta-k-input', 'Meta+K while #text-input is focused reaches the site listener', async () => {
    await boot();
    await page.locator('#text-input').click();
    await siteListener(); await resetSiteHits();
    await kb('Meta+K', 90);
    ok(Boolean(findHit(await siteHits(), 'Meta+K')), 'Meta+K delivered', 'not delivered');
    return { actual: 'Meta+K delivered' };
  }],
  ['ctrl-shift-k-input', 'Ctrl+Shift+K while #text-input is focused reaches the site listener', async () => {
    await boot();
    await page.locator('#text-input').click();
    await siteListener(); await resetSiteHits();
    await kb('Control+Shift+K', 90);
    ok(Boolean(findHit(await siteHits(), 'Control+Shift+K')), 'Ctrl+Shift+K delivered', 'not delivered');
    return { actual: 'Ctrl+Shift+K delivered' };
  }],
];
for (const [tag, expected, run] of EDITABLE_CASES) {
  C('input', `IN-${tag}`, expected, `boot; ${tag}`, run);
}
// contenteditable + textarea injected after boot
const DYNAMIC_EDITABLES = [
  ['contenteditable', `<div id="ce-probe" contenteditable="true" style="position:fixed;left:900px;top:120px;width:240px;height:60px;background:#fff">editable text</div>`],
  ['textarea', `<textarea id="ta-probe" style="position:fixed;left:900px;top:220px;width:240px;height:60px"></textarea>`],
];
for (const [tag, html] of DYNAMIC_EDITABLES) {
  C('input', `IN-${tag}-typing`, `injected ${tag}: typing jkl is not intercepted and Escape returns to sink`,
    `boot; inject ${tag}; click; type; Escape`, async () => {
      await boot();
      await page.evaluate((h) => {
        const wrap = document.createElement('div');
        wrap.innerHTML = h;
        document.body.append(wrap.firstElementChild);
      }, html);
      await page.waitForTimeout(250);
      const sel = tag === 'contenteditable' ? '#ce-probe' : '#ta-probe';
      await page.locator(sel).click();
      await page.keyboard.type('jkl', { delay: 25 });
      if (tag === 'contenteditable') {
        ok((await page.locator(sel).innerText()).includes('jkl'), 'contenteditable contains jkl',
          await page.locator(sel).innerText());
      } else {
        eq(await page.locator(sel).inputValue(), 'jkl', 'textarea value');
      }
      eq((await state()).mode, 'normal', 'mode normal');
      await kb('Escape', 220);
      eq(await activeEl(), 'shadow:flash-input', 'sink focused');
      return { actual: `value=jkl, mode normal, sink restored` };
    });
}
// shadow DOM / iframe boundaries
C('shadow', 'SH-open-root-not-indexed', 'open shadow-root text is outside the indexed tree; no crash',
  'boot; inject open shadow root with unique text; flash query', async () => {
    await boot();
    await page.evaluate(() => {
      const hostEl = document.createElement('div');
      hostEl.id = 'shadow-probe';
      hostEl.style.cssText = 'position:fixed;left:900px;top:400px;width:260px;height:80px;background:#fff;z-index:50';
      document.body.append(hostEl);
      hostEl.attachShadow({ mode: 'open' }).innerHTML = '<p>shadow unique zebra words</p>';
    });
    await page.waitForTimeout(350);
    await enterFlash(); await insertText('shadow unique');
    const s = await waitState((s) => s.flash?.query === 'shadow unique', 2500, 'shadow q');
    eq(s.flash.matchCount, 0, 'shadow text not indexed');
    eq(await page.locator('#lazyvim-flash-host').count(), 1, 'one host');
    return { actual: `matches=${s.flash.matchCount}` };
  });
C('shadow', 'SH-closed-root-no-crash', 'closed shadow root does not crash the content script',
  'boot; inject closed shadow root; j', async () => {
    await boot();
    await page.evaluate(() => {
      const hostEl = document.createElement('div');
      hostEl.id = 'closed-shadow-probe';
      hostEl.style.cssText = 'position:fixed;left:900px;top:500px;width:200px;height:60px;background:#fff';
      document.body.append(hostEl);
      const sr = hostEl.attachShadow({ mode: 'closed' });
      sr.innerHTML = '<p>closed secret</p>';
    });
    await page.waitForTimeout(300);
    await kb('j', 100);
    const s = await state();
    eq(s.mode, 'normal', 'mode');
    eq(await page.locator('#lazyvim-flash-host').count(), 1, 'one host');
    return { actual: `mode=${s.mode}, no crash` };
  });
C('shadow', 'IF-iframe-not-indexed', 'iframe content is not indexed (all_frames:false) and parent still works',
  'boot; inject iframe with unique text; flash query; j', async () => {
    await boot();
    await page.evaluate(() => {
      const f = document.createElement('iframe');
      f.id = 'probe-frame';
      f.style.cssText = 'position:fixed;left:900px;top:400px;width:300px;height:120px;z-index:50';
      f.srcdoc = '<body style="margin:0"><p>iframe unique zebra words</p></body>';
      document.body.append(f);
    });
    await page.waitForTimeout(500);
    const frameHasHost = await page.evaluate(() => {
      const f = document.getElementById('probe-frame');
      return Boolean(f.contentDocument?.getElementById('lazyvim-flash-host'));
    });
    eq(frameHasHost, false, 'no extension host inside iframe');
    await enterFlash(); await insertText('iframe unique');
    const s = await waitState((s) => s.flash?.query === 'iframe unique', 2500, 'iframe q');
    eq(s.flash.matchCount, 0, 'iframe text not indexed');
    await kb('Escape', 100);
    const before = await state();
    await kb('j', 100);
    const after = await state();
    ok(after.cursor.lineIndex !== before.cursor.lineIndex, 'parent j still works',
      `${before.cursor.lineIndex}->${after.cursor.lineIndex}`);
    return { actual: `matches=0, parent j ${before.cursor.lineIndex}->${after.cursor.lineIndex}` };
  });
C('shadow', 'FRAME-focus-parent', 'clicking inside the iframe does not move the parent cursor or crash',
  'boot; inject iframe; click iframe body; j in parent', async () => {
    await boot();
    await page.evaluate(() => {
      const f = document.createElement('iframe');
      f.id = 'focus-frame';
      f.style.cssText = 'position:fixed;left:900px;top:400px;width:300px;height:120px;z-index:50';
      f.srcdoc = '<body style="margin:0"><p id="inside">iframe focus text</p></body>';
      document.body.append(f);
    });
    await page.waitForTimeout(450);
    const frame = page.frames().find((f) => f !== page.mainFrame());
    const before = await state();
    if (frame) {
      await frame.locator('#inside').click().catch(() => {});
      await page.waitForTimeout(150);
    }
    const after = await state();
    eq(after.cursor.absIndex, before.cursor.absIndex, 'parent cursor unchanged');
    eq(await page.locator('#lazyvim-flash-host').count(), 1, 'parent host intact');
    return { actual: `parent cursor unchanged at ${after.cursor.absIndex}` };
  });
C('shadow', 'DYN-mutation-indexed', 'text added after boot is indexed after the MutationObserver rebuild',
  'boot; append #dyn-probe text; flash query', async () => {
    await boot();
    await page.evaluate(() => {
      const p = document.createElement('p');
      p.id = 'dyn-probe';
      p.textContent = 'dynamic zebra content';
      p.style.cssText = 'position:fixed;left:900px;top:300px;background:#fff;z-index:40;margin:0';
      document.body.append(p);
    });
    await page.waitForTimeout(450);
    await enterFlash(); await insertText('dynamic zebra');
    const s = await waitState((s) => s.flash?.query === 'dynamic zebra', 3000, 'dynamic q');
    eq(s.flash.matchCount, 1, 'new text indexed');
    return { actual: `matches=${s.flash.matchCount}` };
  });

// ================================================================ 5. IME
async function focusSink() {
  await page.evaluate(() => {
    const input = document.getElementById('lazyvim-flash-host')?.shadowRoot?.getElementById('flash-input');
    if (input) input.focus({ preventScroll: true });
  });
  await page.waitForTimeout(60);
}
async function pkoFlashReady() {
  await boot();
  await anchorAt('#p-ko');
  await focusSink();
  await enterFlash();
}
const ENTRY_JAMO = ['ㄴ', 'ㄱ', 'ㅎ'];
for (const jamo of ENTRY_JAMO) {
  C('ime', `IM-ENTRY-${jamo}`, `entry s while composing ${jamo}: flash query stays empty after commit`,
    `boot; focus sink; imeSetComposition ${jamo}; s; insertText ${jamo}`, async () => {
      await boot();
      eq(await activeEl(), 'shadow:flash-input', 'sink focused');
      const cdp = await newCDPSession(page);
      await imeCompose(cdp, jamo);
      await kb('s');
      await waitState((s) => s.mode === 'flash' && s.flash, 3000, 'flash entry while composing');
      await imeCommit(cdp, jamo);
      await page.waitForTimeout(250);
      const s = await state();
      eq(s.flash.query, '', 'entry jamo discarded');
      eq(s.mode, 'flash', 'still flash');
      await cdp.detach();
      return { actual: `query=${JSON.stringify(s.flash.query)}` };
    });
}
C('ime', 'IM-ENTRY-pko', 'entry while composing ㄴ after clicking Korean text keeps query empty',
  'boot; click p-ko; focus sink; compose ㄴ; s; commit', async () => {
    await boot(); await anchorAt('#p-ko'); await focusSink();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, 'ㄴ');
    await kb('s');
    await waitState((s) => s.mode === 'flash', 3000, 'flash pko entry');
    await imeCommit(cdp, 'ㄴ');
    const s = await state();
    eq(s.flash.query, '', 'query empty');
    await cdp.detach();
    return { actual: `query=${JSON.stringify(s.flash.query)}` };
  });
C('ime', 'IM-ENTRY-modal', 'entry while composing ㄴ inside modal keeps query empty',
  'boot; open modal; compose ㄴ; s; commit', async () => {
    await boot(); await openModal();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, 'ㄴ');
    await kb('s');
    await waitState((s) => s.mode === 'flash', 3000, 'modal entry');
    await imeCommit(cdp, 'ㄴ');
    const s = await state();
    eq(s.flash.query, '', 'query empty');
    eq(s.modal.open, true, 'modal open');
    await cdp.detach();
    return { actual: `query=${JSON.stringify(s.flash.query)} modal=${s.modal.open}` };
  });
const LONE_JAMO = ['ㄴ', 'ㄱ', 'ㅏ', 'ㅎ', 'ㅠ'];
for (const jamo of LONE_JAMO) {
  C('ime', `IM-LONE-${jamo}`, `lone jamo ${jamo} committed inside flash is kept`, `boot; s; compose ${jamo}; commit`, async () => {
    await boot(); await enterFlash();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, jamo);
    await imeCommit(cdp, jamo);
    await page.waitForTimeout(250);
    const s = await state();
    eq(s.flash.query, jamo, 'jamo kept');
    eq(s.mode, 'flash', 'still flash');
    await cdp.detach();
    return { actual: `query=${JSON.stringify(s.flash.query)}` };
  });
}
const KO_COMPOSE = [
  ['플', '플'], ['플래', '플래'], ['플래시', '플래시'], ['한글', '한글'],
  ['검색', '검색'], ['테스트', '테스트'], ['점프', '점프'],
];
for (const [tag, q] of KO_COMPOSE) {
  C('ime', `IM-COMPOSE-${tag}`, `IME composition ${q} updates flash.query live and matches Korean text`,
    `boot; click p-ko; s; imeSetComposition ${q}; insertText`, async () => {
      await pkoFlashReady();
      const cdp = await newCDPSession(page);
      await imeCompose(cdp, q);
      let s = await state();
      eq(s.flash.query, q, 'live query');
      await imeCommit(cdp, q);
      s = await waitState((s) => s.flash?.query === q, 3000, 'commit ' + q);
      const info = await oracle(q);
      eq(s.flash.matchCount, info.count, 'matchCount');
      eq(s.flash.hints.length, info.hints, 'hints');
      if (q === '플래시') {
        eq(s.flash.matchCount, 2, '플래시 twice');
        await kb(s.flash.hints[0].label);
        const jump = await waitState((s) => s.mode === 'normal', 3000, 'ko jump');
        eq(jump.cursor.char, '플', 'jump cursor');
      }
      await cdp.detach();
      return { actual: `query=${JSON.stringify(s.flash.query)} matches=${s.flash.matchCount} hints=${s.flash.hints.length}` };
    });
}
C('ime', 'IM-COMPOSE-steps', '플 -> 플래 -> 플래시 composition updates query at each step',
  'boot; click p-ko; s; compose 플; compose 플래; compose 플래시; commit', async () => {
    await pkoFlashReady();
    const cdp = await newCDPSession(page);
    for (const step of ['플', '플래', '플래시']) {
      await imeCompose(cdp, step);
      const s = await state();
      eq(s.flash.query, step, `query ${step}`);
    }
    await imeCommit(cdp, '플래시');
    const s = await waitState((s) => s.flash?.query === '플래시' && s.flash.matchCount === 2, 3000, 'final ko');
    eq(s.flash.hints.length, 2, 'two Korean hints');
    await cdp.detach();
    return { actual: `query=플래시 matches=${s.flash.matchCount}` };
  });
C('ime', 'IM-ESC-compose', 'Escape during composition exits flash without residue; re-entry is empty',
  'boot; s; compose 플; Escape; s', async () => {
    await boot(); await enterFlash();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, '플');
    await kb('Escape', 150);
    let s = await waitState((s) => s.mode === 'normal', 3000, 'escape compose');
    const value = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('flash-input').value);
    eq(value, '', 'input cleared');
    await enterFlash();
    s = await state();
    eq(s.flash.query, '', 're-entry empty');
    await cdp.detach();
    return { actual: `input="" reentry="${s.flash.query}"` };
  });
C('ime', 'IM-ESC-compose-partial', 'Escape after a partial Korean composition leaves no residue',
  'boot; click p-ko; s; compose 플래; Escape', async () => {
    await pkoFlashReady();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, '플래');
    await kb('Escape', 150);
    const s = await waitState((s) => s.mode === 'normal', 3000, 'escape partial');
    const value = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('flash-input').value);
    eq(value, '', 'input cleared');
    await cdp.detach();
    return { actual: `input=${JSON.stringify(value)}` };
  });
C('ime', 'IM-ESC-compose-visual', 'Escape during visual-mode composition returns to visual without residue',
  'boot; click p1; v; s; compose 플; Escape', async () => {
    await boot(); await anchorAt('#p1'); await kb('v'); await enterFlash();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, '플');
    await kb('Escape', 150);
    const s = await waitState((s) => s.mode === 'visual', 3000, 'visual return');
    eq(s.visual !== null, true, 'visual selection restored');
    await cdp.detach();
    return { actual: `mode=${s.mode}` };
  });
const IME_KEYS = [
  ['HangulMode', 'Lang1', 21],
  ['Process', 'Lang1', 21],
  ['Alt', 'AltRight', 225],
  ['AltGraph', 'AltRight', 225],
];
for (const [key, code, vk] of IME_KEYS) {
  for (const mode of ['normal', 'flash']) {
    C('ime', `IM-TOGGLE-${key}-${mode}`, `${key}/${code} is not swallowed (site listener sees it) in ${mode} mode`,
      `boot; ${mode === 'flash' ? 's; ' : ''}install listener; dispatch ${key}`, async () => {
        await boot();
        if (mode === 'flash') await enterFlash();
        await siteListener(); await resetSiteHits();
        const cdp = await newCDPSession(page);
        await imeKey(cdp, key, code, vk);
        const hits = await siteHits();
        const hit = hits.find((h) => h.key === key || h.code === code);
        ok(Boolean(hit), `${key} keydown reaches document`, JSON.stringify(hits.map((h) => h.key)));
        const s = await state();
        eq(s.mode, mode === 'flash' ? 'flash' : 'normal', 'mode unchanged');
        if (mode === 'flash') eq(s.flash.query, '', 'query unchanged');
        eq(await activeEl(), 'shadow:flash-input', 'sink still focused');
        await cdp.detach();
        return { actual: `hit=${JSON.stringify(hit)} mode=${s.mode}` };
      });
  }
}
C('ime', 'IM-NORMAL-cleanup', 'committed jamo in normal mode leaves the sink empty and vim keys work',
  'boot; compose ㄴ; commit ㄴ; j', async () => {
    await boot();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, 'ㄴ');
    await imeCommit(cdp, 'ㄴ');
    await page.waitForTimeout(250);
    const value = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('flash-input').value);
    eq(value, '', 'sink empty');
    const before = await state();
    await kb('j', 100);
    const after = await state();
    ok(after.cursor.lineIndex !== before.cursor.lineIndex, 'j works after normal composition',
      `${before.cursor.lineIndex}->${after.cursor.lineIndex}`);
    await cdp.detach();
    return { actual: `input="" j ${before.cursor.lineIndex}->${after.cursor.lineIndex}` };
  });
C('ime', 'IM-NORMAL-cleanup2', 'committed 플 in normal mode leaves no query and h works', 'boot; compose 플; commit; h', async () => {
  await boot();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '플');
  await imeCommit(cdp, '플');
  await page.waitForTimeout(200);
  const value = await page.evaluate(() =>
    document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('flash-input').value);
  eq(value, '', 'sink empty');
  await kb('l', 80);
  const before = await state();
  await kb('h', 80);
  const after = await state();
  eq(after.cursor.absIndex, before.cursor.absIndex - 1, 'h works');
  await cdp.detach();
  return { actual: `abs ${before.cursor.absIndex}->${after.cursor.absIndex}` };
});
C('ime', 'IM-REENTRY-after-compose', 's after a committed composition starts empty; second s also empty',
  'boot; compose ㄴ; commit; s; Escape; s', async () => {
    await boot();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, 'ㄴ'); await imeCommit(cdp, 'ㄴ');
    await page.waitForTimeout(200);
    await enterFlash();
    let s = await state(); eq(s.flash.query, '', 'first entry');
    await kb('Escape', 100);
    await enterFlash();
    s = await state(); eq(s.flash.query, '', 'second entry');
    await cdp.detach();
    return { actual: 'both entries empty' };
  });
C('ime', 'IM-REENTRY-after-jump', 's after a Korean label jump starts empty', 'boot; click p-ko; s; compose 플래시; label; s', async () => {
  await pkoFlashReady();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '플래시'); await imeCommit(cdp, '플래시');
  const s1 = await waitState((s) => s.flash?.query === '플래시' && s.flash.hints.length === 2, 3000, 'ko');
  await kb(s1.flash.hints[0].label);
  await waitState((s) => s.mode === 'normal', 3000, 'ko jump');
  await enterFlash();
  const s = await state();
  eq(s.flash.query, '', 'empty on re-entry');
  await cdp.detach();
  return { actual: `query=${JSON.stringify(s.flash.query)}` };
});
C('ime', 'IM-KO-jump', 'Korean flash label jump lands on 플래시', 'boot; click p-ko; s; insertText 플래시; label', async () => {
  await pkoFlashReady();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '플래시'); await imeCommit(cdp, '플래시');
  const s1 = await waitState((s) => s.flash?.query === '플래시' && s.flash.hints.length === 2, 3000, 'ko');
  await kb(s1.flash.hints[0].label);
  const s = await waitState((s) => s.mode === 'normal', 3000, 'ko jump');
  eq(s.cursor.char, '플', 'cursor char');
  ok(s.cursor.text.includes('플래시'), 'line', s.cursor.text);
  await cdp.detach();
  return { actual: `cursor=${JSON.stringify(s.cursor.char)}` };
});
C('ime', 'IM-KO-visual', 'Korean flash from visual mode extends the selection', 'boot; click p-ko; v; s; compose 플래시; label', async () => {
  await boot(); await anchorAt('#p-ko'); await kb('v');
  await enterFlash();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '플래시'); await imeCommit(cdp, '플래시');
  const s1 = await waitState((s) => s.flash?.query === '플래시' && s.flash.hints.length === 2, 3000, 'ko visual');
  await kb(s1.flash.hints[1].label);
  const s = await waitState((s) => s.mode === 'visual', 3000, 'ko visual jump');
  ok(s.visual.span > 1, 'selection extended', s.visual.span);
  await cdp.detach();
  return { actual: `span=${s.visual.span}` };
});
C('ime', 'IM-KO-max-length', 'Korean query is capped at 40 graphemes', 'boot; s; insertText 45 가', async () => {
  await boot(); await enterFlash(); await insertText('가'.repeat(45));
  const s = await waitState((s) => s.flash && s.flash.query.length === 40, 3000, 'ko max');
  eq(s.flash.query, '가'.repeat(40), 'capped');
  return { actual: `len=${s.flash.query.length}` };
});
C('ime', 'IM-KO-modal', 'Korean composition inside the modal stays scoped to the modal', 'boot; open modal; s; compose 모달; commit', async () => {
  await boot(); await openModal(); await enterFlash();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '모달');
  let s = await state();
  eq(s.flash.query, '모달', 'live query');
  await imeCommit(cdp, '모달');
  s = await waitState((s) => s.flash?.query === '모달', 2500, 'modal ko');
  eq(s.flash.matchCount, 0, 'no Korean modal text');
  eq(s.modal.open, true, 'modal open');
  await cdp.detach();
  return { actual: `query=${JSON.stringify(s.flash.query)} matches=${s.flash.matchCount}` };
});
C('ime', 'IM-KO-sink-clean', 'Korean composition does not mutate page text or host count',
  'boot; click p-ko; s; compose 플래시; Escape', async () => {
    await boot(); await anchorAt('#p-ko');
    const text0 = await page.evaluate(() => document.body.innerText);
    await enterFlash();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, '플래시');
    await kb('Escape', 150);
    await page.waitForTimeout(150);
    const text1 = await page.evaluate(() => document.body.innerText);
    eq(text1, text0, 'page text untouched');
    eq(await page.locator('#lazyvim-flash-host').count(), 1, 'one host');
    await cdp.detach();
    return { actual: 'page text unchanged, hosts=1' };
  });
C('ime', 'IM-ENTRY-visible-hints', 'entry while composing does not leave stale hints', 'boot; s; compose ㄴ; commit; Escape; s', async () => {
  await boot();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, 'ㄴ'); await kb('s');
  await waitState((s) => s.mode === 'flash', 2500, 'entry compose');
  await imeCommit(cdp, 'ㄴ');
  const s = await state();
  eq(s.flash.hints.length, 0, 'no hints');
  eq(await visibleHintCount(), 0, 'no badges');
  await cdp.detach();
  return { actual: 'hints=0 badges=0' };
});

// --- extra scroll-box / modal / input / frame coverage ---
C('scroll', 'SB-Ctrl-d-twice', 'two Ctrl+d presses scroll the box about two half-pages and keep window fixed',
  'boot; reveal box; row 3; Ctrl+d; Ctrl+d', async () => {
    await boxStart(3);
    const y0 = await page.evaluate(() => scrollY);
    await kb('Control+d', 300); await kb('Control+d', 380);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const y1 = await page.evaluate(() => scrollY);
    ok(t > 150, 'box scrolled >150', t);
    eq(y1, y0, 'window fixed');
    return { actual: `box=${t} window=${y0}` };
  });
C('scroll', 'SB-Ctrl-f-twice', 'two Ctrl+f presses reach the box bottom without moving the window',
  'boot; reveal box; row 3; Ctrl+f; Ctrl+f', async () => {
    await boxStart(3);
    await kb('Control+f', 350); await kb('Control+f', 450);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const y = await page.evaluate(() => scrollY);
    ok(t > 250, 'box advanced more than one full page', t);
    eq(y, 0, 'window fixed');
    return { actual: `box=${t} window=${y}` };
  });
C('scroll', 'SB-3Ctrl-e', 'three Ctrl+e presses scroll the box three rows',
  'boot; reveal box; row 3; Ctrl+e x3', async () => {
    await boxStart(3);
    await kb('Control+e', 200); await kb('Control+e', 200); await kb('Control+e', 300);
    const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    ok(t >= 48 && t <= 80, 'three row-ish scroll', t);
    return { actual: `scrollTop=${t}` };
  });
C('scroll', 'SB-H-after-j', 'H returns to the box top after j moves down', 'boot; reveal box; row 3; j j; H', async () => {
  await boxStart(3); await kbSeq(['j', 'j']); await kb('H', 120);
  const s = await state();
  ok(s.cursor.rect.y < 55, 'top row', s.cursor.rect.y);
  return { actual: `y=${s.cursor.rect.y} ${s.cursor.text}` };
});
C('scroll', 'SB-L-after-j', 'L returns to the box bottom after j', 'boot; reveal box; row 3; j; L', async () => {
  await boxStart(3); await kb('j', 100); await kb('L', 120);
  const s = await state();
  ok(s.cursor.rect.y > 150, 'bottom row', s.cursor.rect.y);
  return { actual: `y=${s.cursor.rect.y} ${s.cursor.text}` };
});
C('scroll', 'SB-M-after-G', 'M centers a row after G scrolled the box', 'boot; reveal box; row 3; G; M', async () => {
  await boxStart(3); await kb('G', 300); await kb('M', 120);
  const s = await state();
  const cy = s.cursor.rect.y + s.cursor.rect.height / 2;
  ok(Math.abs(cy - 108) < 70, 'middle row', cy);
  return { actual: `y=${Math.round(cy)} ${s.cursor.text}` };
});
C('scroll', 'SB-zz-after-G', 'zz after G clamps at the box bottom and keeps the cursor visible',
  'boot; reveal box; row 3; G; z z', async () => {
    await boxStart(3); await kb('G', 300); await kb('z'); await kb('z', 150); await page.waitForTimeout(300);
    const s = await state();
    ok(s.cursor.rect.y > 150 && s.cursor.rect.y < 210, 'cursor visible near bottom', s.cursor.rect.y);
    return { actual: `y=${s.cursor.rect.y} ${s.cursor.text}` };
  });
C('scroll', 'SB-Ctrl-u-at-top', 'Ctrl+u at box top is a no-op', 'boot; reveal box; row 3; Ctrl+u', async () => {
  await boxStart(3);
  const y0 = await page.evaluate(() => scrollY);
  await kb('Control+u', 300);
  const t = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
  eq(t, 0, 'box top');
  eq(await page.evaluate(() => scrollY), y0, 'window fixed');
  return { actual: `box=0 window=${y0}` };
});
C('scroll', 'SB-query-after-scroll', 'flash after Ctrl+d sees the newly revealed rows, not clipped ones',
  'boot; reveal box; row 3; Ctrl+d; s; tree row 7 alpha', async () => {
    await boxStart(3); await kb('Control+d', 380);
    await enterFlash(); await insertText('tree row 7 alpha');
    const s = await waitState((s) => s.flash?.query === 'tree row 7 alpha', 2500, 'row7 query');
    eq(s.flash.matchCount, 1, 'row 7 visible');
    const info = await oracle('tree row 7 alpha');
    eq(info.count, 1, 'oracle row 7');
    return { actual: `matches=${s.flash.matchCount}` };
  });
C('modal', 'MD-open-after-scroll', 'open modal after scrolling to the button; cursor is inside the dialog',
  'boot; scroll to open button; click; inspect', async () => {
    await boot();
    await page.locator('#open-test-modal').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.locator('#open-test-modal').click();
    await page.waitForTimeout(450);
    const s = await waitState((s) => s.modal.open && s.mode === 'normal', 3000, 'modal after scroll');
    const box = await page.locator('#test-modal').boundingBox();
    ok(s.cursor.rect.y >= box.y - 2 && s.cursor.rect.y <= box.y + box.height, 'cursor in modal bounds', s.cursor.rect.y);
    ok(s.cursor.text.includes('modal'), 'modal text', s.cursor.text);
    return { actual: `cursor=${JSON.stringify(s.cursor.text)}` };
  });
C('modal', 'MD-query-beta-gamma', 'modal query beta gamma matches the modal paragraph only',
  'boot; open modal; s; beta gamma', async () => {
    await boot(); await openModal(); await enterFlash(); await insertText('beta gamma');
    const s = await waitState((s) => s.flash?.query === 'beta gamma', 2500, 'beta gamma');
    eq(s.flash.matchCount, 1, 'one modal match');
    eq(s.flash.hints.length, 1, 'one hint');
    return { actual: `matches=${s.flash.matchCount}` };
  });
C('modal', 'MD-enter-nonclickable', 'Enter on non-interactive modal text does not crash or close the modal',
  'boot; open modal; Enter', async () => {
    await boot(); await openModal();
    const before = await state();
    await kb('Enter', 200);
    const s = await state();
    eq(s.modal.open, true, 'modal open');
    eq(s.mode, 'normal', 'mode');
    eq(s.cursor.absIndex, before.cursor.absIndex, 'cursor unchanged');
    return { actual: `modal=${s.modal.open} cursor=${s.cursor.absIndex}` };
  });
C('modal', 'MD-flash-escape', 'Escape from modal flash returns to normal with the modal still open',
  'boot; open modal; s; fla; Escape', async () => {
    await boot(); await openModal(); await enterFlash(); await insertText('fla');
    await kb('Escape', 150);
    const s = await waitState((s) => s.mode === 'normal' && !s.flash, 2500, 'modal escape');
    eq(s.modal.open, true, 'modal open');
    return { actual: `mode=${s.mode} modal=${s.modal.open}` };
  });
C('modal', 'MD-close-and-null', 'closing the modal clears modal state and restores body indexing',
  'boot; open modal; click close', async () => {
    await boot(); await openModal();
    await page.locator('#close-test-modal').click();
    const s = await waitState((s) => s.modal.open === false, 3000, 'closed');
    eq(s.modal.id, '', 'modal id cleared');
    const line0 = s.cursor.lineIndex;
    await kb('j', 100);
    const s2 = await state();
    ok(s2.cursor.lineIndex !== line0, 'body j works', `${line0}->${s2.cursor.lineIndex}`);
    return { actual: `modal=${JSON.stringify(s.modal)}` };
  });
C('modal', 'MD-input-ctrl-k', 'Ctrl+K in the modal input reaches the site listener (extension defers)',
  'boot; open modal; click input; Ctrl+K', async () => {
    await boot(); await openModal();
    await page.locator('#modal-input').click();
    await siteListener(); await resetSiteHits();
    await kb('Control+K', 100);
    ok(Boolean(findHit(await siteHits(), 'Control+K')), 'Ctrl+K delivered', 'not delivered');
    eq((await state()).modal.open, true, 'modal open');
    return { actual: 'Ctrl+K delivered' };
  });
C('modal', 'MD-input-escape-twice', 'Escape returns to sink; a second Escape in normal keeps the modal open',
  'boot; open modal; click input; Escape; Escape', async () => {
    await boot(); await openModal();
    await page.locator('#modal-input').click();
    await kb('Escape', 180);
    eq(await activeEl(), 'shadow:flash-input', 'sink');
    await kb('Escape', 120);
    const s = await state();
    eq(s.modal.open, true, 'modal still open');
    eq(s.mode, 'normal', 'normal');
    return { actual: `modal=${s.modal.open}` };
  });
C('input', 'IN-escape-twice', 'Escape out of input then Escape in normal is safe; value survives',
  'boot; click text-input; type abc; Escape; Escape', async () => {
    await boot(); await page.locator('#text-input').click();
    await page.keyboard.type('abc');
    await kb('Escape', 180); await kb('Escape', 120);
    eq(await page.locator('#text-input').inputValue(), 'abc', 'value');
    eq(await activeEl(), 'shadow:flash-input', 'sink');
    return { actual: 'value=abc, sink focused' };
  });
C('input', 'IN-gi-after-value', 'gi focuses text-input without clearing its value', 'boot; type input; Escape; gi', async () => {
  await boot(); await page.locator('#text-input').click(); await page.keyboard.type('keep');
  await kb('Escape', 200); await kb('g'); await kb('i', 200);
  eq(await activeEl(), 'text-input', 'focused');
  eq(await page.locator('#text-input').inputValue(), 'keep', 'value kept');
  return { actual: `active=${await activeEl()} value=keep` };
});
C('input', 'IN-select-injected', 'injected select does not break vim keys after blur',
  'boot; inject select; focus it; Escape; j', async () => {
    await boot();
    await page.evaluate(() => {
      const sel = document.createElement('select');
      sel.id = 'select-probe';
      sel.style.cssText = 'position:fixed;left:900px;top:300px;z-index:40';
      sel.innerHTML = '<option>one</option><option>two</option>';
      document.body.append(sel);
    });
    await page.waitForTimeout(250);
    await page.locator('#select-probe').focus();
    await kb('Escape', 200);
    eq(await activeEl(), 'shadow:flash-input', 'sink');
    const before = await state();
    await kb('j', 100);
    const after = await state();
    ok(after.cursor.lineIndex !== before.cursor.lineIndex, 'j works', `${before.cursor.lineIndex}->${after.cursor.lineIndex}`);
    return { actual: `j ${before.cursor.lineIndex}->${after.cursor.lineIndex}` };
  });
C('input', 'IN-contenteditable-escape', 'contenteditable Escape returns focus to sink and preserves text',
  'boot; inject contenteditable; type; Escape', async () => {
    await boot();
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.id = 'ce-two';
      d.contentEditable = 'true';
      d.textContent = 'base';
      d.style.cssText = 'position:fixed;left:900px;top:350px;width:200px;height:50px;background:#fff;z-index:40';
      document.body.append(d);
    });
    await page.waitForTimeout(250);
    await page.locator('#ce-two').click();
    await page.keyboard.press('End');
    await page.keyboard.type('xy');
    eq(await page.locator('#ce-two').innerText(), 'basexy', 'text');
    await kb('Escape', 200);
    eq(await activeEl(), 'shadow:flash-input', 'sink');
    return { actual: `text=basexy` };
  });
C('input', 'IN-flash-after-input', 'toString: flash works after leaving an input', 'boot; click input; Escape; s; fla', async () => {
  await boot(); await page.locator('#text-input').click(); await kb('Escape', 180);
  await enterFlash(); await insertText('fla');
  const s = await waitState((s) => s.flash?.query === 'fla', 2500, 'fla after input');
  eq(s.flash.matchCount, 4, 'matches');
  return { actual: `matches=${s.flash.matchCount}` };
});
C('shadow', 'IF-nested-frame', 'nested iframe inside an iframe does not crash the parent', 'boot; inject nested frames; j', async () => {
  await boot();
  await page.evaluate(() => {
    const f = document.createElement('iframe');
    f.id = 'outer-frame';
    f.style.cssText = 'position:fixed;left:900px;top:450px;width:300px;height:120px;z-index:40';
    f.srcdoc = '<body><iframe srcdoc="<p>deep frame text</p>" style="width:200px;height:60px"></iframe></body>';
    document.body.append(f);
  });
  await page.waitForTimeout(500);
  const before = await state();
  await kb('j', 120);
  const after = await state();
  eq(await page.locator('#lazyvim-flash-host').count(), 1, 'one parent host');
  ok(after.cursor.lineIndex !== before.cursor.lineIndex, 'parent j works', `${before.cursor.lineIndex}->${after.cursor.lineIndex}`);
  return { actual: `parent j ${before.cursor.lineIndex}->${after.cursor.lineIndex}` };
});
C('shadow', 'SH-open-no-pageerror', 'injecting an open shadow root produces no page errors', 'boot; inject shadow; wait; check', async () => {
  await boot();
  await page.evaluate(() => {
    const h = document.createElement('div');
    h.id = 'shadow-clean';
    h.style.cssText = 'position:fixed;left:900px;top:200px;width:100px;height:40px';
    document.body.append(h);
    h.attachShadow({ mode: 'open' }).innerHTML = '<span>clean</span>';
  });
  await page.waitForTimeout(300);
  await kb('j', 100);
  eq(await page.locator('#lazyvim-flash-host').count(), 1, 'one host');
  eq(active.pageErrors.length, 0, 'page errors', JSON.stringify(active.pageErrors));
  return { actual: 'no page errors' };
});
// --- extra IME coverage ---
C('ime', 'IM-LONE-more-1', 'lone jamo ㅁ is kept in flash', 'boot; s; compose ㅁ; commit', async () => {
  await boot(); await enterFlash();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, 'ㅁ'); await imeCommit(cdp, 'ㅁ');
  const s = await state(); eq(s.flash.query, 'ㅁ', 'kept'); await cdp.detach();
  return { actual: `query=${JSON.stringify(s.flash.query)}` };
});
C('ime', 'IM-LONE-more-2', 'lone jamo ㅇ is kept in flash', 'boot; s; compose ㅇ; commit', async () => {
  await boot(); await enterFlash();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, 'ㅇ'); await imeCommit(cdp, 'ㅇ');
  const s = await state(); eq(s.flash.query, 'ㅇ', 'kept'); await cdp.detach();
  return { actual: `query=${JSON.stringify(s.flash.query)}` };
});
C('ime', 'IM-KO-phrase', 'Korean phrase 플래시 점프 matches once', 'boot; click p-ko; s; compose/commit 플래시 점프', async () => {
  await pkoFlashReady();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '플래시 점프'); await imeCommit(cdp, '플래시 점프');
  const s = await waitState((s) => s.flash?.query === '플래시 점프', 3000, 'phrase');
  const info = await oracle('플래시 점프');
  eq(s.flash.matchCount, info.count, 'count');
  eq(s.flash.matchCount, 1, 'one phrase');
  await cdp.detach();
  return { actual: `matches=${s.flash.matchCount}` };
});
C('ime', 'IM-KO-phrase2', 'Korean phrase 한글 검색 matches once', 'boot; click p-ko; s; compose/commit 한글 검색', async () => {
  await pkoFlashReady();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '한글 검색'); await imeCommit(cdp, '한글 검색');
  const s = await waitState((s) => s.flash?.query === '한글 검색', 3000, 'phrase2');
  eq(s.flash.matchCount, 1, 'one phrase');
  await cdp.detach();
  return { actual: `matches=${s.flash.matchCount}` };
});
C('ime', 'IM-KO-nomatch', 'Korean query 없음 matches nothing', 'boot; s; compose/commit 없음', async () => {
  await boot(); await enterFlash();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '없음'); await imeCommit(cdp, '없음');
  const s = await state();
  eq(s.flash.matchCount, 0, 'no matches');
  eq(s.flash.hints.length, 0, 'no hints');
  await cdp.detach();
  return { actual: `matches=${s.flash.matchCount}` };
});
C('ime', 'IM-KO-backspace', 'Backspace after Korean commit shortens 플래시 to 플래 and keeps matches',
  'boot; click p-ko; s; commit 플래시; Backspace', async () => {
    await pkoFlashReady();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, '플래시'); await imeCommit(cdp, '플래시');
    await kb('Backspace', 150);
    const s = await state();
    eq(s.flash.query, '플래', 'query');
    eq(s.flash.matchCount, 2, 'matches');
    await cdp.detach();
    return { actual: `query=${JSON.stringify(s.flash.query)} matches=${s.flash.matchCount}` };
  });
C('ime', 'IM-KO-backspace-twice', 'two Backspaces after Korean commit reach 플 with two matches',
  'boot; click p-ko; s; commit 플래시; Backspace x2', async () => {
    await pkoFlashReady();
    const cdp = await newCDPSession(page);
    await imeCompose(cdp, '플래시'); await imeCommit(cdp, '플래시');
    await kb('Backspace', 120); await kb('Backspace', 120);
    const s = await state();
    eq(s.flash.query, '플', 'query');
    eq(s.flash.matchCount, 2, 'matches');
    await cdp.detach();
    return { actual: `query=${JSON.stringify(s.flash.query)}` };
  });
C('ime', 'IM-VISUAL-LINE-entry', 'composition during visual-line entry stays linewise', 'boot; click p1; V; s; compose ㄴ; commit; Escape', async () => {
  await boot(); await anchorAt('#p1'); await kb('V'); await enterFlash();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, 'ㄴ'); await imeCommit(cdp, 'ㄴ');
  await kb('Escape', 150);
  const s = await waitState((s) => s.mode === 'visual-line', 2500, 'linewise return');
  eq(s.visual.linewise, true, 'linewise');
  await cdp.detach();
  return { actual: `mode=${s.mode}` };
});
C('ime', 'IM-AFTER-G-composition', 'composition after G leaves vim motions intact', 'boot; G; compose ㄴ; commit; gg', async () => {
  await boot(); await kb('G', 300);
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, 'ㄴ'); await imeCommit(cdp, 'ㄴ');
  await page.waitForTimeout(200);
  await kb('g'); await kb('g', 300);
  const s = await state();
  eq(s.cursor.lineIndex, 0, 'gg works');
  await cdp.detach();
  return { actual: `line=${s.cursor.lineIndex}` };
});
C('ime', 'IM-TOGGLE-visual', 'HangulMode is not swallowed in visual mode', 'boot; click p1; v; install listener; HangulMode', async () => {
  await boot(); await anchorAt('#p1'); await kb('v');
  await siteListener(); await resetSiteHits();
  const cdp = await newCDPSession(page);
  await imeKey(cdp, 'HangulMode', 'Lang1', 21);
  ok((await siteHits()).some((h) => h.key === 'HangulMode' || h.code === 'Lang1'), 'toggle reaches site',
    JSON.stringify((await siteHits()).map((h) => h.key)));
  eq((await state()).mode, 'visual', 'still visual');
  await cdp.detach();
  return { actual: 'delivered in visual mode' };
});
C('ime', 'IM-TOGGLE-input', 'HangulMode while a page input is focused reaches the site listener', 'boot; click text-input; HangulMode', async () => {
  await boot(); await page.locator('#text-input').click();
  await siteListener(); await resetSiteHits();
  const cdp = await newCDPSession(page);
  await imeKey(cdp, 'HangulMode', 'Lang1', 21);
  ok((await siteHits()).some((h) => h.key === 'HangulMode' || h.code === 'Lang1'), 'toggle reaches site',
    JSON.stringify((await siteHits()).map((h) => h.key)));
  eq(await activeEl(), 'text-input', 'input keeps focus');
  await cdp.detach();
  return { actual: 'delivered with input focused' };
});
C('ime', 'IM-ENTRY-after-G', 'entry while composing after G keeps query empty', 'boot; G; compose ㄴ; s; commit', async () => {
  await boot(); await kb('G', 300);
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, 'ㄴ'); await kb('s');
  await waitState((s) => s.mode === 'flash', 2500, 'entry after G');
  await imeCommit(cdp, 'ㄴ');
  const s = await state(); eq(s.flash.query, '', 'empty'); await cdp.detach();
  return { actual: `query=${JSON.stringify(s.flash.query)}` };
});
C('ime', 'IM-HINT-labels', 'Korean flash hints have distinct labels and two badges', 'boot; click p-ko; s; compose/commit 플래시', async () => {
  await pkoFlashReady();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '플래시'); await imeCommit(cdp, '플래시');
  const s = await waitState((s) => s.flash?.query === '플래시' && s.flash.hints.length === 2, 3000, 'ko hints');
  const labels = s.flash.hints.map((h) => h.label);
  eq(new Set(labels).size, 2, 'two unique labels');
  eq(await visibleHintCount(), 2, 'two badges');
  await cdp.detach();
  return { actual: `labels=${labels.join('')}` };
});
C('ime', 'IM-SINK-after-jump', 'sink stays focused after a Korean flash jump', 'boot; click p-ko; s; commit 플래시; label', async () => {
  await pkoFlashReady();
  const cdp = await newCDPSession(page);
  await imeCompose(cdp, '플래시'); await imeCommit(cdp, '플래시');
  const s1 = await waitState((s) => s.flash?.query === '플래시' && s.flash.hints.length === 2, 3000, 'ko');
  await kb(s1.flash.hints[0].label);
  await waitState((s) => s.mode === 'normal', 2500, 'ko jump');
  eq(await activeEl(), 'shadow:flash-input', 'sink focused');
  await cdp.detach();
  return { actual: 'sink focused' };
});

C('ime', 'IM-KO-JAMO-gks', 'ASCII gks matches 한 once and the hint text is 한',
  'boot; click p-ko; s; type gks', async () => {
    await pkoFlashReady();
    await typeFlash('gks', true);
    const s = await waitState((s) => s.flash?.query === 'gks', 3000, 'gks');
    eq(s.flash.matchCount, 1, 'one match');
    eq(s.flash.hints.length, 1, 'one hint');
    eq(s.flash.hints[0].text, '한', 'hint text');
    return { actual: `matches=${s.flash.matchCount} text=${JSON.stringify(s.flash.hints[0].text)}` };
  });
C('ime', 'IM-KO-JAMO-gksrmf', 'ASCII gksrmf matches 한글 once and the hint text is 한글',
  'boot; click p-ko; s; type gksrmf', async () => {
    await pkoFlashReady();
    await typeFlash('gksrmf', true);
    const s = await waitState((s) => s.flash?.query === 'gksrmf', 3000, 'gksrmf');
    eq(s.flash.matchCount, 1, 'one match');
    eq(s.flash.hints.length, 1, 'one hint');
    eq(s.flash.hints[0].text, '한글', 'hint text');
    return { actual: `matches=${s.flash.matchCount} text=${JSON.stringify(s.flash.hints[0].text)}` };
  });
C('ime', 'IM-KO-CHO-gr', 'ASCII gr matches 한글 once through 초성',
  'boot; click p-ko; s; type gr', async () => {
    await pkoFlashReady();
    await typeFlash('gr', true);
    const s = await waitState((s) => s.flash?.query === 'gr', 3000, 'gr');
    eq(s.flash.matchCount, 1, 'one match');
    eq(s.flash.hints.length, 1, 'one hint');
    eq(s.flash.hints[0].text, '한글', 'hint text');
    return { actual: `matches=${s.flash.matchCount} text=${JSON.stringify(s.flash.hints[0].text)}` };
  });
C('ime', 'IM-KO-CHO-g-reserve', 'after ASCII g the r label is reserved, so r extends the query to gr',
  'boot; click p-ko; s; type g; check labels; type r', async () => {
    await pkoFlashReady();
    await typeFlash('g', true);
    let s = await waitState((s) => s.flash?.query === 'g', 3000, 'g');
    const labels = s.flash.hints.map((hint) => hint.label);
    ok(!labels.includes('r'), 'r is not a hint label', labels.join(''));
    ok(!labels.includes('k'), 'k is not a hint label', labels.join(''));
    await kb('r');
    s = await waitState((s) => s.flash?.query === 'gr', 3000, 'gr typed');
    eq(s.flash.query, 'gr', 'query extended');
    return { actual: `labels=${labels.join('')} query=${JSON.stringify(s.flash.query)}` };
  });

// ================================================================ RUNNER
const startedAt = new Date().toISOString();
const runStart = Date.now();
const results = [];
let fatal = null;
const selected = CASES.filter((c) => !ONLY || c.category === ONLY);
const limited = LIMIT > 0 ? selected.slice(0, LIMIT) : selected;
const planned = {};
const seenIds = new Set();
const duplicateIds = [];
for (const c of selected) {
  planned[c.category] = (planned[c.category] || 0) + 1;
  if (seenIds.has(c.id)) duplicateIds.push(c.id);
  seenIds.add(c.id);
}
if (duplicateIds.length) throw new Error('duplicate case ids: ' + duplicateIds.join(', '));
console.log(`matrix: ${limited.length} cases selected (registered ${CASES.length})`);
console.log('planned by category: ' + Object.entries(planned).map(([k, v]) => `${k}=${v}`).join(' '));
let done = 0;
try {
  for (const c of limited) {
    const rec = {
      id: c.id,
      category: c.category,
      expected: c.expected,
      steps: c.steps,
      actual: '',
      ok: false,
      detail: '',
      pageErrors: [],
      trace: [],
      durationMs: 0,
    };
    active = rec;
    const t0 = Date.now();
    try {
      const out = await withTimeout(c.run(), CASE_TIMEOUT);
      rec.ok = true;
      rec.actual = out && typeof out === 'object' && out.actual !== undefined
        ? String(out.actual)
        : 'matched expectation';
    } catch (e) {
      rec.ok = false;
      rec.actual = e instanceof CheckFailure ? String(e.actual) : String(e.message || e);
      rec.detail = e instanceof CheckFailure && e.expected !== undefined
        ? `check expected: ${typeof e.expected === 'string' ? e.expected : JSON.stringify(e.expected)}`
        : String(e.stack || e.message || e);
    }
    rec.durationMs = Date.now() - t0;
    rec.trace = rec.trace.slice(-20);
    results.push(rec);
    done += 1;
    if (!rec.ok) {
      console.log(`FAIL  ${rec.id} :: ${rec.actual}`);
    } else if (done % 25 === 0 || done === limited.length) {
      console.log(`ok ${done}/${limited.length}`);
    }
    active = null;
  }
} catch (e) {
  fatal = String(e.stack || e.message || e);
  console.error('FATAL', fatal);
} finally {
  const finishedAt = new Date().toISOString();
  const byCategory = {};
  for (const r of results) {
    byCategory[r.category] ||= { total: 0, passed: 0, failed: 0, skipped: 0 };
    byCategory[r.category].total += 1;
    if (r.ok) byCategory[r.category].passed += 1;
    else byCategory[r.category].failed += 1;
  }
  const totals = {
    registered: CASES.length,
    selected: limited.length,
    executed: results.length,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    skipped: limited.length - results.length,
  };
  const payload = {
    generatedAt: finishedAt,
    startedAt,
    durationMs: Date.now() - runStart,
    environment: {
      chromePath: CHROME,
      browserVersion,
      viewport: { width: 1280, height: 720 },
      fixture: FIXTURE,
      extensionDir: EXT,
      extensionId: extensionId(EXT),
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      playwrightCore: '1.65.2',
    },
    filters: { category: ONLY || null, limit: LIMIT || null },
    totals,
    uniqueCaseIds: new Set(results.map((r) => r.id)).size,
    byCategory,
    fatal,
    results,
  };
  fs.mkdirSync(ART, { recursive: true });
  fs.writeFileSync(path.join(ART, 'matrix-results.json'), JSON.stringify(payload, null, 2));
  console.log('\n---- matrix summary ----');
  for (const [category, stat] of Object.entries(byCategory)) {
    console.log(`${category.padEnd(10)} ${stat.passed}/${stat.total} passed, ${stat.failed} failed`);
  }
  console.log(`TOTAL ${totals.passed}/${totals.executed} passed, ${totals.failed} failed, ${totals.skipped} skipped (${Math.round(payload.durationMs / 1000)}s)`);
  console.log(`results -> ${path.join(ART, 'matrix-results.json')}`);
  await context.close().catch(() => {});
  server.close();
  if (fatal) process.exitCode = 2;
}

function extensionId(dir) {
  const digest = crypto.createHash('sha256').update(dir).digest().subarray(0, 16);
  let id = '';
  for (const b of digest) id += String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15));
  return id;
}
