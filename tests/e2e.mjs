// E2E: real Chromium with the unpacked extension loaded (Playwright + --load-extension).
// Run: xvfb-run -a -s "-screen 0 1400x900x24" node e2e.mjs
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
const PORT = Number(process.env.PORT || 8917);
const BASE = `http://127.0.0.1:${PORT}`;
const ART = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(ART, { recursive: true });

const results = [];
let failed = 0;
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed++;
    results.push({ name, ok: false, err: e.message });
    console.log(`FAIL  ${name}\n      ${e.message.split('\n').join('\n      ')}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/fixture')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(FIXTURE));
  } else if (req.url.startsWith('/blank')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>blank</title><body style="margin:0"><div style="height:3000px"></div>');
  } else {
    res.writeHead(404); res.end('nope');
  }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vimflash-e2e-'));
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

const pages = context.pages();
const page = pages[0] || (await context.newPage());
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));

const host = () => page.locator('#lazyvim-flash-host');

async function state() {
  return page.evaluate(() => {
    const el = document.getElementById('lazyvim-flash-host');
    if (!el) return null;
    try { return JSON.parse(el.dataset.vimflashState); } catch { return null; }
  });
}
async function waitState(pred, timeout = 4000, label = 'state') {
  const t0 = Date.now();
  let s = await state();
  while (!s || !pred(s)) {
    if (Date.now() - t0 > timeout) {
      throw new Error(`timeout waiting for ${label}; last state: ${JSON.stringify(s)?.slice(0, 700)}`);
    }
    await page.waitForTimeout(50);
    s = await state();
  }
  return s;
}
async function key(k, opts = {}) {
  await page.keyboard.press(k, opts);
  await page.waitForTimeout(40);
}
async function boot() {
  await page.goto(`${BASE}/fixture.html`, { waitUntil: 'load' });
  const s = await waitState((s) => s.mode === 'normal' && s.cursor && s.cursor.rect.width > 0, 8000, 'extension boot');
  return s;
}
function near(a, b, tol) { return Math.abs(a - b) <= tol; }

// Chromium derives an unpacked extension's id from sha256(absolute path).
function extensionId(dir) {
  const digest = crypto.createHash('sha256').update(dir).digest().subarray(0, 16);
  let id = '';
  for (const b of digest) id += String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15));
  return id;
}

try {
  // ---------------------------------------------------------------- T1 boot
  let s0;
  await step('T1 cursor exists on page load (normal mode)', async () => {
    s0 = await boot();
    assert(await host().count() === 1, `expected exactly one host, got ${await host().count()}`);
    const shadowMode = await page.evaluate(() => document.getElementById('lazyvim-flash-host').shadowRoot?.mode);
    assert(shadowMode === 'open', `shadowRoot mode is ${shadowMode}`);
    assert(s0.enabled === true, 'enabled should default to true');
    assert(s0.mode === 'normal', `mode ${s0.mode}`);
    const r = s0.cursor.rect;
    assert(r.x >= 0 && r.y >= 0 && r.x + r.width <= 1280 && r.y + r.height <= 720,
      `cursor rect outside viewport: ${JSON.stringify(r)}`);
    assert(s0.index.lines > 10, `expected >10 indexed lines, got ${s0.index.lines}`);
    assert(typeof s0.cursor.char === 'string' && s0.cursor.char.length > 0, 'cursor.char empty');
    console.log(`      cursor char=${JSON.stringify(s0.cursor.char)} line=${s0.cursor.lineIndex} rect=${JSON.stringify(r)}`);
  });

  // ---------------------------------------------------------------- T2 hjkl
  await step('T2 h/l move by character, j/k by line', async () => {
    const a = await state();
    await key('l');
    let b = await state();
    assert(b.cursor.absIndex === a.cursor.absIndex + 1,
      `l: absIndex ${a.cursor.absIndex} -> ${b.cursor.absIndex}`);
    await key('l'); await key('l');
    b = await state();
    assert(b.cursor.absIndex === a.cursor.absIndex + 3, `3x l: ${b.cursor.absIndex}`);
    await key('h');
    b = await state();
    assert(b.cursor.absIndex === a.cursor.absIndex + 2, `h: ${b.cursor.absIndex}`);
    const beforeJ = await state();
    await key('j');
    const afterJ = await state();
    assert(afterJ.cursor.lineIndex > beforeJ.cursor.lineIndex,
      `j: line ${beforeJ.cursor.lineIndex} -> ${afterJ.cursor.lineIndex}`);
    assert(afterJ.cursor.rect.y > beforeJ.cursor.rect.y,
      `j: rect.y ${beforeJ.cursor.rect.y} -> ${afterJ.cursor.rect.y}`);
    await key('k');
    const afterK = await state();
    assert(afterK.cursor.lineIndex === beforeJ.cursor.lineIndex,
      `k: line ${afterK.cursor.lineIndex} != ${beforeJ.cursor.lineIndex}`);
  });

  // ---------------------------------------------------------------- T3 w/b
  await step('T2b j/k stay inside the current column', async () => {
    await boot();
    // sidebar column: j walks the sidebar lines, never the article
    await key('j');
    let s = await state();
    assert(s.cursor.text.includes('menu one'), `sidebar j1 -> ${JSON.stringify(s.cursor.text)}`);
    assert(s.cursor.rect.x < 240, `sidebar j1 crossed columns: x=${s.cursor.rect.x}`);
    await key('j');
    s = await state();
    assert(s.cursor.text.includes('menu two'), `sidebar j2 -> ${JSON.stringify(s.cursor.text)}`);
    await key('k'); await key('k');
    s = await state();
    assert(s.cursor.absIndex === 0, `k,k did not return to the start char: ${s.cursor.absIndex}`);
    // from the heading, j must stay in the article column
    await page.locator('h1').click({ position: { x: 8, y: 16 } });
    s = await waitState((s) => s.cursor.text.includes('vim flash fixture'), 3000, 'click h1');
    await key('j');
    s = await state();
    assert(s.cursor.rect.x >= 240,
      `h1 j crossed into another column: x=${s.cursor.rect.x} line=${JSON.stringify(s.cursor.text)}`);
    assert(!/sidebar|menu /.test(s.cursor.text), `h1 j landed on sidebar text: ${JSON.stringify(s.cursor.text)}`);
    // article column: p1 -> p2 -> p3 first line -> p3 wrapped line
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    s = await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click p1');
    await key('j');
    s = await state();
    assert(s.cursor.text.includes('flash appears here'), `p1 j -> ${JSON.stringify(s.cursor.text)}`);
    await key('j');
    s = await state();
    assert(s.cursor.text.includes('lorem ipsum'), `p2 j -> ${JSON.stringify(s.cursor.text)}`);
    await key('j');
    s = await state();
    assert(s.cursor.text.includes('tempor'), `p3 j -> ${JSON.stringify(s.cursor.text)}`);
  });

  await step('T2c j never lands on control characters', async () => {
    await boot();
    for (let i = 0; i < 14; i++) {
      await key('j');
      const s = await state();
      assert(!/[\u0000-\u001f\u007f]/.test(s.cursor.char),
        `cursor stopped on control char ${JSON.stringify(s.cursor.char)} at line ${s.cursor.lineIndex}`);
    }
  });

  // ---------------------------------------------------------------- T3 w/b
  await step('T3 w/b move to word starts', async () => {
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    let s = await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click on p1');
    assert(s.cursor.charIndex <= 2, `click should land near line start, charIndex=${s.cursor.charIndex}`);
    await key('w');
    s = await state();
    assert(s.cursor.char === 'b', `w: cursor char ${JSON.stringify(s.cursor.char)} (expected b of beta)`);
    await key('w');
    s = await state();
    assert(s.cursor.char === 'g', `w: cursor char ${JSON.stringify(s.cursor.char)} (expected g of gamma)`);
    await key('b');
    s = await state();
    assert(s.cursor.char === 'b', `b: cursor char ${JSON.stringify(s.cursor.char)} (expected b of beta)`);
    await key('b');
    s = await state();
    assert(s.cursor.char === 'a', `b: cursor char ${JSON.stringify(s.cursor.char)} (expected a of alpha)`);
  });

  // ---------------------------------------------------------------- T4 0/$
  await step('T4 0 and $ jump to line ends', async () => {
    await key('0');
    let s = await state();
    assert(s.cursor.charIndex === 0, `0: charIndex ${s.cursor.charIndex}`);
    await key('$');
    s = await state();
    assert(s.cursor.charIndex === s.cursor.text.length - 1,
      `$: charIndex ${s.cursor.charIndex} != ${s.cursor.text.length - 1}`);
  });

  // ---------------------------------------------------------------- T5 M
  await step('T5 M moves to viewport middle', async () => {
    await key('M');
    const s = await state();
    const cx = s.cursor.rect.x + s.cursor.rect.width / 2;
    const cy = s.cursor.rect.y + s.cursor.rect.height / 2;
    assert(near(cy, 360, 180), `M: cursor center y=${cy} too far from 360`);
    assert(near(cx, 640, 320), `M: cursor center x=${cx} too far from 640`);
    console.log(`      M -> center (${Math.round(cx)},${Math.round(cy)}) char=${JSON.stringify(s.cursor.char)}`);
  });

  // ---------------------------------------------------------------- T6 ctrl-d/u
  await step('T6 Ctrl+d/Ctrl+u scroll half page, cursor keeps screen anchor', async () => {
    const before = await state();
    const y0 = await page.evaluate(() => window.scrollY);
    const pagesBefore = context.pages().length;
    await key('Control+d');
    await page.waitForTimeout(400);
    const y1 = await page.evaluate(() => window.scrollY);
    const mid = await state();
    assert(y1 > y0 + 250, `Ctrl+d: scrollY ${y0} -> ${y1} (expected about +360)`);
    assert(near(y1 - y0, 360, 80), `Ctrl+d: scrolled ${y1 - y0}px, expected ~360`);
    assert(near(mid.cursor.rect.y, before.cursor.rect.y, 110),
      `Ctrl+d: cursor screen y ${before.cursor.rect.y} -> ${mid.cursor.rect.y}`);
    assert(context.pages().length === pagesBefore, 'Ctrl+d opened a new tab (bookmark shortcut leaked)');
    await key('Control+u');
    await page.waitForTimeout(400);
    const y2 = await page.evaluate(() => window.scrollY);
    assert(y2 < y1 - 250, `Ctrl+u: scrollY ${y1} -> ${y2}`);
    assert(context.pages().length === pagesBefore, 'Ctrl+u opened view-source (browser shortcut not cancelled)');
    console.log(`      scroll ${y0} -> ${y1} -> ${y2}, cursor y ${before.cursor.rect.y} -> ${mid.cursor.rect.y}`);
  });

  // ---------------------------------------------------------------- T7 visual
  await step('T7 visual mode selects, y copies to clipboard', async () => {
    await boot();
    await key('0');
    await key('v');
    let s = await waitState((s) => s.mode === 'visual', 2000, 'visual mode');
    await key('l'); await key('l'); await key('l'); await key('l');
    s = await state();
    assert(s.visual, 'visual state missing');
    assert(s.visual.span === 5, `visual span ${s.visual.span} != 5`);
    const expected = s.cursor.text.slice(0, 5);
    assert(s.visual.selectedText === expected,
      `selectedText ${JSON.stringify(s.visual.selectedText)} != ${JSON.stringify(expected)}`);
    await page.screenshot({ path: path.join(ART, '03-visual.png') });
    await key('y');
    s = await waitState((s) => s.mode === 'normal', 2000, 'normal after y');
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert(clip === expected, `clipboard ${JSON.stringify(clip)} != ${JSON.stringify(expected)}`);
    console.log(`      copied ${JSON.stringify(clip)} (${clip.length} chars)`);
  });

  // ---------------------------------------------------------------- T8 flash
  await step('T8 flash: multi-char query, hints, label jump', async () => {
    await boot();
    await key('s');
    let s = await waitState((s) => s.mode === 'flash' && s.flash, 2000, 'flash mode');
    assert(s.flash.query === '' && s.flash.matchCount === 0, 'flash should start empty with 0 matches');
    await page.keyboard.type('fla', { delay: 60 });
    s = await waitState((s) => s.flash && s.flash.query === 'fla', 3000, 'flash query fla');
    assert(s.flash.matchCount >= 3, `matchCount ${s.flash.matchCount} < 3`);
    assert(s.flash.hints.length >= 3, `hints ${s.flash.hints.length} < 3`);
    for (const h of s.flash.hints) {
      assert(h.text.toLowerCase() === 'fla', `hint text ${JSON.stringify(h.text)}`);
      assert(typeof h.label === 'string' && h.label.length === 1, `bad label ${h.label}`);
      assert(h.targetRect && h.labelRect, 'hint rects missing');
    }
    // Stale hint badges from earlier intermediate queries ('f', 'fl') must not stay visible.
    const visibleHints = async () => page.evaluate(() => {
      const sr = document.getElementById('lazyvim-flash-host').shadowRoot;
      return [...sr.querySelectorAll('.hint')].filter((e) =>
        !e.hidden && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0).length;
    });
    let vis = await visibleHints();
    assert(vis === s.flash.hints.length,
      `visible hint badges ${vis} != state hints ${s.flash.hints.length} (stale hints leaking)`);
    await page.screenshot({ path: path.join(ART, '02-flash.png') });
    const target = s.flash.hints.find((h) => h.text.toLowerCase() === 'fla');
    console.log(`      query=fla matches=${s.flash.matchCount} hints=${s.flash.hints.map((h) => h.label).join('')}`);
    await key(target.label);
    s = await waitState((s) => s.mode === 'normal' && !s.flash, 3000, 'jump back to normal');
    assert(s.cursor.char.toLowerCase() === 'f',
      `after jump cursor char ${JSON.stringify(s.cursor.char)} (expected f)`);
    assert(near(s.cursor.rect.x, target.targetRect.x, 10) && near(s.cursor.rect.y, target.targetRect.y, 10),
      `after jump cursor rect ${JSON.stringify(s.cursor.rect)} != target ${JSON.stringify(target.targetRect)}`);
    vis = await visibleHints();
    assert(vis === 0, `after jump ${vis} hint badges are still visible`);

    // single match query 'final' + label jump
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash again');
    await page.keyboard.type('final', { delay: 50 });
    s = await waitState((s) => s.flash && s.flash.query === 'final' && s.flash.matchCount === 1, 3000, 'query final');
    assert(s.flash.hints.length === 1, `hints for final: ${s.flash.hints.length}`);
    await key(s.flash.hints[0].label);
    s = await waitState((s) => s.mode === 'normal', 3000, 'jump to final');
    assert(s.cursor.text.includes('final'), `cursor line ${JSON.stringify(s.cursor.text)} lacks final`);
  });

  await step('T8b Escape cancels flash, backspace edits query', async () => {
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash');
    await page.keyboard.type('zz', { delay: 50 });
    let s = await waitState((s) => s.flash && s.flash.query === 'zz', 2000, 'query zz');
    assert(s.flash.matchCount === 0, 'zz should have 0 matches');
    await key('Backspace');
    s = await state();
    assert(s.flash.query === 'z', `backspace: ${s.flash.query}`);
    await key('Escape');
    s = await waitState((s) => s.mode === 'normal' && !s.flash, 2000, 'escape out of flash');
    assert(s.visual === null, 'visual should be null');
  });

  // ---------------------------------------------------------------- T9 input
  await step('T9 typing inside an input is not intercepted', async () => {
    await boot();
    await page.locator('#text-input').click();
    await page.keyboard.type('jjjvss', { delay: 40 });
    const val = await page.locator('#text-input').inputValue();
    assert(val === 'jjjvss', `input value ${JSON.stringify(val)}`);
    const s = await state();
    assert(s.mode === 'normal' && !s.flash, `mode ${s.mode} should stay normal`);
  });

  // ---------------------------------------------------------------- T10 popup toggle
  await step('T10 popup toggle disables and re-enables the extension live', async () => {
    await boot();
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId(EXT)}/popup/popup.html`);
    await popup.waitForSelector('#enabled', { timeout: 5000 });
    assert(await popup.isChecked('#enabled'), 'popup should start checked');
    await popup.locator('label.switch').click();
    await page.waitForTimeout(500);
    await page.bringToFront();
    let s = await state();
    assert(s.enabled === false, `content script still enabled after popup toggle: ${s.enabled}`);
    const hidden = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('layer').hidden);
    assert(hidden === true, 'overlay is still visible while disabled');
    const before = s.cursor.absIndex;
    await key('j');
    s = await state();
    assert(s.cursor.absIndex === before, 'keys are still intercepted while disabled');
    await popup.bringToFront();
    await popup.locator('label.switch').click();
    await page.waitForTimeout(500);
    s = await state();
    assert(s.enabled === true, 'content script did not re-enable');
    await popup.close();
    await page.bringToFront();
  });

  // ---------------------------------------------------------------- T11 integrity
  await step('T11 page text untouched, no extra hosts, no errors', async () => {
    await boot();
    const before = await page.evaluate(() => ({
      text: document.body.innerText,
      hosts: document.querySelectorAll('#lazyvim-flash-host, lazyvim-flash-host').length,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    await key('l'); await key('j'); await key('M'); await key('v'); await key('Escape');
    await page.locator('#text-input').click();
    await page.keyboard.type('abc');
    const after = await page.evaluate(() => ({
      text: document.body.innerText,
      hosts: document.querySelectorAll('#lazyvim-flash-host, lazyvim-flash-host').length,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    assert(after.text === before.text, 'body.innerText changed (page text was mutated)');
    assert(after.hosts === 1, `host count ${after.hosts}`);
    assert(after.scrollWidth === before.scrollWidth, `document scrollWidth changed ${before.scrollWidth} -> ${after.scrollWidth}`);
    assert(consoleErrors.length === 0, `console errors: ${consoleErrors.slice(0, 5).join(' | ')}`);
  });

  await page.screenshot({ path: path.join(ART, '01-normal.png') });
} finally {
  console.log('\n---- summary ----');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : ' :: ' + r.err}`);
  console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
  await context.close().catch(() => {});
  server.close();
  process.exit(failed ? 1 : 0);
}
