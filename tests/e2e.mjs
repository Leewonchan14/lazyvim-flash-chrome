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
async function prefixPanelInfo() {
  return page.evaluate(() => {
    const root = document.getElementById('lazyvim-flash-host').shadowRoot;
    const panel = root.querySelector('.prefix-panel');
    if (!panel) return null;
    const badge = root.querySelector('.state-badge');
    const style = getComputedStyle(panel);
    const rect = panel.getBoundingClientRect();
    const badgeRect = badge.getBoundingClientRect();
    return {
      text: panel.textContent,
      hidden: panel.hidden,
      display: style.display,
      pointerEvents: style.pointerEvents,
      width: rect.width,
      right: rect.right,
      bottom: rect.bottom,
      badgeTop: badgeRect.top,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight
    };
  });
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
async function pillText() {
  return page.evaluate(() =>
    document.getElementById('lazyvim-flash-host').shadowRoot.querySelector('.pill')?.textContent || '');
}
function near(a, b, tol) { return Math.abs(a - b) <= tol; }

// Chromium derives an unpacked extension's id from sha256(absolute path).
function extensionId(dir) {
  const digest = crypto.createHash('sha256').update(dir).digest().subarray(0, 16);
  let id = '';
  for (const b of digest) id += String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15));
  return id;
}

async function openPopup() {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId(EXT)}/popup/popup.html`);
  await popup.waitForSelector('#enabled', { timeout: 5000 });
  return popup;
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
    assert(!s.flash.hints.some((h) => h.label === 's'),
      "label 's' would extend the query to 'flas' but is still shown (flash label guarantee)");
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

  // ------------------------------------------------- display:contents wrappers
  await step('T8c flash reaches text inside display:contents wrappers', async () => {
    await boot();
    const box = await page.evaluate(() => {
      const el = document.getElementById('contents-wrap');
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    assert(box.w === 0 && box.h === 0, `display:contents wrapper has a box: ${JSON.stringify(box)}`);
    await page.evaluate(() => document.getElementById('p-contents').scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(400); // scroll-triggered reindex
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash');
    await page.keyboard.type('xylophone', { delay: 40 });
    let s = await waitState((s) => s.flash && s.flash.query === 'xylophone', 3000, 'query xylophone');
    assert(s.flash.matchCount === 1, `display:contents text not indexed: matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints.length === 1, `hints ${s.flash.hints.length}`);
    await key(s.flash.hints[0].label);
    s = await waitState((s) => s.mode === 'normal' && !s.flash, 3000, 'jump into contents wrapper');
    assert(s.cursor.text.includes('xylophone'), `cursor line ${JSON.stringify(s.cursor.text)} lacks xylophone`);
  });

  await step('T38 flash labels: hand-friendly whitelist ordered by match distance', async () => {
    const FLASH_LABELS = 'asdfghjklqwertyuiopzxcvbnmASDFGHJKLQWERTYUIOPZXCVBNM';
    await boot();
    const queryHints = async (q) => {
      if ((await state()).mode === 'flash') {
        await key('Escape');
        await waitState((s) => s.mode === 'normal' && !s.flash, 2000, 'leave flash');
      }
      await key('s');
      await waitState((s) => s.mode === 'flash', 2000, 'flash for ' + q);
      await page.keyboard.type(q, { delay: 40 });
      const s = await waitState((s) => s.flash && s.flash.query === q, 3000, `flash query ${q}`);
      return s.flash.hints;
    };
    const assertLabelOrder = (hints, q) => {
      assert(hints.length > 0, `${q}: no hints`);
      for (let i = 1; i < hints.length; i += 1) {
        const previous = FLASH_LABELS.indexOf(hints[i - 1].label);
        const current = FLASH_LABELS.indexOf(hints[i].label);
        assert(previous >= 0 && current >= 0 && current > previous,
          `${q}: labels ${hints.map((h) => h.label).join('')} not in whitelist order`);
      }
    };

    // 'ur' labels start with 'a' (allowed), and the closest match of 'ure'
    // sits after the far word-start anchor, so anchorDistance order != distance order.
    let hints = await queryHints('ur');
    assert(hints.length >= 2, `ur: hints ${hints.length} < 2`);
    assert(hints[0].label === 'a', `ur: first label ${hints[0].label} (expected a)`);
    assertLabelOrder(hints, 'ur');
    for (let i = 1; i < hints.length; i += 1) {
      const previous = hints[i - 1];
      const current = hints[i];
      assert(previous.distance < current.distance ||
        (previous.distance === current.distance && previous.absIndex < current.absIndex),
        `ur: hints not ordered by match.distance: ${hints.map((h) => h.distance).join(',')}`);
    }

    // Broad query 't' uses more than the 26 lowercase labels, so uppercase labels appear.
    hints = await queryHints('t');
    assertLabelOrder(hints, 't');
    assert(hints.length > 26, `t: hints ${hints.length} (expected > 26)`);
    assert(hints.some((h) => /[A-Z]/.test(h.label)),
      `t: no uppercase label in ${hints.map((h) => h.label).join('')}`);
    await key('Escape');
    await waitState((s) => s.mode === 'normal' && !s.flash, 2000, 'leave flash');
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

  // ---------------------------------------------------------------- T12 word motions
  await step('T12 e/E/W/B/ge/gE word motions', async () => {
    await boot();
    await page.locator('#p-hyphen').click({ position: { x: 4, y: 10 } });
    let s = await waitState((s) => s.cursor.text.includes('foo-bar-baz'), 3000, 'click p-hyphen');
    assert(s.cursor.char === 'f', `start ${JSON.stringify(s.cursor.char)}`);
    await key('e');
    s = await state();
    assert(s.cursor.char === 'o' && s.cursor.charIndex === 2, `e -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key('E');
    s = await state();
    assert(s.cursor.char === 'z', `E -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key('0');
    await key('W');
    s = await state();
    assert(s.cursor.char === 'q' && s.cursor.text.includes('qux'), `W -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key('B');
    s = await state();
    assert(s.cursor.char === 'f', `B -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key('W');
    await key('g'); await key('E');
    s = await state();
    assert(s.cursor.char === 'z', `gE -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key('g'); await key('e');
    s = await state();
    assert(s.cursor.char === '-' && s.cursor.charIndex === 7,
      `ge from z -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} (expected -@7)`);
    await key('g'); await key('e');
    s = await state();
    assert(s.cursor.char === 'r' && s.cursor.charIndex === 6,
      `ge from - -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} (expected r@6)`);
  });

  // ---------------------------------------------------------------- T13 line edges
  await step('T13 ^/g_/$ line edges', async () => {
    await boot();
    await page.locator('#pre1').click({ position: { x: 20, y: 8 } });
    let s = await waitState((s) => s.cursor.text.includes('indented line'), 3000, 'click pre1');
    await key('^');
    s = await state();
    assert(s.cursor.char === 'i' && s.cursor.charIndex === 4,
      `^ -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} text=${JSON.stringify(s.cursor.text)}`);
    await key('g'); await key('_');
    s = await state();
    const expectedLast = s.cursor.text.replace(/\s+$/, '').length - 1;
    assert(s.cursor.char === 's' && s.cursor.charIndex === expectedLast,
      `g_ -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} != ${expectedLast}`);
    await key('$');
    s = await state();
    assert(s.cursor.charIndex === s.cursor.text.length - 1,
      `$ -> ${s.cursor.charIndex} != ${s.cursor.text.length - 1}`);
  });

  // ---------------------------------------------------------------- T14 gg/G/counts
  await step('T14 gg/G, 3j/3l/5G counts', async () => {
    await boot();
    await key('j'); await key('j'); await key('j');
    const seq = await state();
    await boot();
    await key('3'); await key('j');
    let s = await state();
    assert(s.pending === '', `3j left pending=${JSON.stringify(s.pending)}`);
    assert(s.cursor.lineIndex === seq.cursor.lineIndex && s.cursor.absIndex === seq.cursor.absIndex,
      `3j (${s.cursor.lineIndex}/${s.cursor.absIndex}) != 3x j (${seq.cursor.lineIndex}/${seq.cursor.absIndex})`);
    await key('5'); await key('G');
    s = await state();
    assert(s.cursor.lineIndex === 4, `5G -> line ${s.cursor.lineIndex}`);
    assert(s.pending === '', `5G left pending=${JSON.stringify(s.pending)}`);
    await key('g'); await key('g');
    s = await waitState((s) => s.cursor.lineIndex === 0, 3000, 'gg first line');
    const start = await state();
    await key('3'); await key('l');
    s = await state();
    assert(s.cursor.absIndex === start.cursor.absIndex + 3,
      `3l ${start.cursor.absIndex} -> ${s.cursor.absIndex}`);
    await key('G');
    s = await waitState((s) => s.cursor.lineIndex === s.index.lines - 1, 3000, 'G last indexed line');
    const gScroll = await page.evaluate(() => window.scrollY);
    const gMax = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    assert(near(gScroll, gMax, 10), `G scrollY ${gScroll} != document bottom ${gMax}`);
    assert(s.cursor.text.length > 0, 'G left an empty line');
  });

  // ---------------------------------------------------------------- T15 H/M/L
  await step('T15 H/M/L screen positions', async () => {
    await boot();
    await key('M');
    let s = await state();
    const cyM = s.cursor.rect.y + s.cursor.rect.height / 2;
    assert(near(cyM, 360, 200), `M y=${cyM}`);
    await key('H');
    s = await state();
    assert(s.cursor.rect.y < 120, `H y=${s.cursor.rect.y}`);
    await key('L');
    s = await state();
    assert(s.cursor.rect.y > 580, `L y=${s.cursor.rect.y}`);
  });

  // ---------------------------------------------------------------- T16 f/t/;,
  await step('T16 f/F/t/T/;/, char find', async () => {
    await boot();
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click p1');
    await key('f');
    let s = await state();
    assert(s.pending === 'f', `pending after f = ${JSON.stringify(s.pending)}`);
    await key('a');
    s = await state();
    assert(s.cursor.char === 'a' && s.cursor.charIndex === 4, `fa -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key(';');
    s = await state();
    assert(s.cursor.char === 'a' && s.cursor.charIndex === 9, `; -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key(',');
    s = await state();
    assert(s.cursor.charIndex === 4, `, -> ${s.cursor.charIndex}`);
    await key('0'); await key('2'); await key('f'); await key('a');
    s = await state();
    assert(s.cursor.charIndex === 9, `2fa -> ${s.cursor.charIndex}`);
    await key('$'); await key('F'); await key('a');
    s = await state();
    assert(s.cursor.charIndex === 52, `Fa from $ -> ${s.cursor.charIndex} (expected 52)`);
    await key('0'); await key('t'); await key('a');
    s = await state();
    assert(s.cursor.char === 'h' && s.cursor.charIndex === 3, `ta -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
  });

  // ---------------------------------------------------------------- T17 %
  await step('T17 % bracket match', async () => {
    await boot();
    await page.locator('#p-brackets').click({ position: { x: 4, y: 10 } });
    let s = await waitState((s) => s.cursor.text.includes('(alpha beta)'), 3000, 'click brackets');
    await key('%');
    s = await state();
    assert(s.cursor.char === ')' && s.cursor.charIndex === 11, `% -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key('%');
    s = await state();
    assert(s.cursor.char === '(' && s.cursor.charIndex === 0, `% back -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
  });

  // ---------------------------------------------------------------- T18 paragraphs/sentences
  await step('T18 {/} paragraphs, (/) sentences', async () => {
    await boot();
    await page.locator('#p-hyphen').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('foo-bar-baz'), 3000, 'click p-hyphen');
    await key('}');
    let s = await state();
    assert(s.cursor.text.includes('Alpha one'), `} -> ${JSON.stringify(s.cursor.text)}`);
    await key('}');
    s = await state();
    assert(s.cursor.text.includes('(alpha beta)'), `}} -> ${JSON.stringify(s.cursor.text)}`);
    await key('{');
    s = await state();
    assert(s.cursor.text.includes('Alpha one'), `{ -> ${JSON.stringify(s.cursor.text)}`);
    await page.locator('#p-sent').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('Alpha one'), 3000, 'click sentence p');
    await key(')');
    s = await state();
    assert(s.cursor.char === 'B' && s.cursor.charIndex === 11, `) -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key(')');
    s = await state();
    assert(s.cursor.char === 'G' && s.cursor.charIndex === 21, `)) -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
    await key('(');
    s = await state();
    assert(s.cursor.char === 'B' && s.cursor.charIndex === 11, `( -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex}`);
  });

  // ---------------------------------------------------------------- T19 * n N
  await step('T19 */# word search + n/N', async () => {
    await boot();
    await page.locator('#p2').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('flash appears here'), 3000, 'click p2');
    await key('*');
    let s = await state();
    assert(s.cursor.char === 'f' && s.cursor.charIndex === 20, `* -> ${s.cursor.char}@${s.cursor.charIndex}`);
    await key('n');
    s = await state();
    assert(s.cursor.charIndex === 39, `n -> ${s.cursor.charIndex}`);
    await key('N');
    s = await state();
    assert(s.cursor.charIndex === 20, `N -> ${s.cursor.charIndex}`);
  });

  // ---------------------------------------------------------------- T20 marks
  await step('T20 marks m{a-z} and jumps', async () => {
    await boot();
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click p1');
    await key('w'); await key('w');
    let s = await state();
    assert(s.cursor.char === 'g', `w,w -> ${JSON.stringify(s.cursor.char)}`);
    await key('m'); await key('a');
    s = await state();
    assert(typeof s.marks === 'number' && s.marks >= 1, `marks = ${s.marks}`);
    await key('G');
    await waitState((s) => s.cursor.lineIndex === s.index.lines - 1, 3000, 'G');
    await key("'"); await key('a');
    s = await state();
    assert(s.cursor.char === 'a' && s.cursor.charIndex === 0 && s.cursor.text.includes('alpha beta'),
      `'a -> ${JSON.stringify(s.cursor.char)}@${s.cursor.charIndex} ${JSON.stringify(s.cursor.text)}`);
    await key('`'); await key('a');
    s = await state();
    assert(s.cursor.char === 'g' && s.cursor.charIndex === 11,
      '`a -> ' + JSON.stringify(s.cursor.char) + '@' + s.cursor.charIndex);
  });

  // ---------------------------------------------------------------- T21 Ctrl+o/i
  await step('T21 Ctrl+o / Ctrl+i jump list', async () => {
    await boot();
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click p1');
    await key('G');
    await waitState((s) => s.cursor.lineIndex === s.index.lines - 1, 3000, 'G');
    await key('Control+o');
    let s = await state();
    assert(s.cursor.text.includes('alpha beta gamma'), `Ctrl+o -> ${JSON.stringify(s.cursor.text)}`);
    await key('Control+i');
    s = await state();
    assert(s.cursor.lineIndex === s.index.lines - 1, `Ctrl+i -> line ${s.cursor.lineIndex} of ${s.index.lines}`);
  });

  // ---------------------------------------------------------------- T22 Ctrl+f/b/e/y
  await step('T22 Ctrl+f/b page scroll, Ctrl+e/y line scroll', async () => {
    await boot();
    const before = await state();
    const y0 = await page.evaluate(() => window.scrollY);
    await key('Control+f');
    await page.waitForTimeout(450);
    const y1 = await page.evaluate(() => window.scrollY);
    const mid = await state();
    assert(y1 > 500 && y1 < 750, `Ctrl+f scrollY ${y0} -> ${y1}`);
    assert(near(mid.cursor.rect.y, before.cursor.rect.y, 140),
      `Ctrl+f cursor y ${before.cursor.rect.y} -> ${mid.cursor.rect.y}`);
    await key('Control+b');
    await page.waitForTimeout(450);
    assert(await page.evaluate(() => window.scrollY) === 0, 'Ctrl+b did not return to top');
    const base = await state();
    await key('Control+e');
    await page.waitForTimeout(350);
    const y3 = await page.evaluate(() => window.scrollY);
    assert(y3 > 10 && y3 < 70, `Ctrl+e scrollY ${y3}`);
    const afterE = await state();
    assert(afterE.cursor.char === base.cursor.char && afterE.cursor.text === base.cursor.text,
      `Ctrl+e moved the cursor character: ${JSON.stringify(base.cursor.char)} -> ${JSON.stringify(afterE.cursor.char)}`);
    await key('Control+y');
    await page.waitForTimeout(350);
    assert(await page.evaluate(() => window.scrollY) === 0, 'Ctrl+y did not return to top');
  });

  // ---------------------------------------------------------------- T23 zz/zt/zb
  await step('T23 zz/zt/zb cursor screen placement', async () => {
    await boot();
    await page.locator('#p-sent').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('Alpha one'), 3000, 'click p-sent');
    await key('z'); await key('z');
    await page.waitForTimeout(350);
    let s = await state();
    const yCenter = s.cursor.rect.y + s.cursor.rect.height / 2;
    assert(near(yCenter, 360, 90), `zz y=${yCenter}`);
    await key('z'); await key('t');
    await page.waitForTimeout(350);
    s = await state();
    assert(s.cursor.rect.y < 90, `zt y=${s.cursor.rect.y}`);
    await key('z'); await key('b');
    await page.waitForTimeout(350);
    s = await state();
    assert(s.cursor.rect.y > 600, `zb y=${s.cursor.rect.y}`);
  });

  // ---------------------------------------------------------------- T24 visual-line + o
  await step('T24 V linewise selection, y copies lines, o swaps', async () => {
    await boot();
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click p1');
    await key('V');
    let s = await state();
    assert(s.mode === 'visual-line' && s.visual && s.visual.linewise === true,
      `V mode=${s.mode} linewise=${s.visual && s.visual.linewise}`);
    await key('j');
    s = await state();
    const picked = s.visual.selectedText;
    assert(picked.includes('alpha beta') && picked.includes('flash appears here') && picked.includes('\n'),
      `linewise text ${JSON.stringify(picked)}`);
    await key('y');
    s = await waitState((s) => s.mode === 'normal', 2000, 'y exits visual-line');
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert(clip === picked, `clipboard ${JSON.stringify(clip)} != ${JSON.stringify(picked)}`);
    // o swaps anchor and cursor
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 2000, 'click p1 again');
    await key('v'); await key('l'); await key('l'); await key('l');
    s = await state();
    const anchor = s.visual.anchorAbs;
    const cur = s.cursor.absIndex;
    await key('o');
    s = await state();
    assert(s.visual.anchorAbs === cur && s.cursor.absIndex === anchor,
      `o: anchor ${anchor}/${s.visual.anchorAbs} cursor ${cur}/${s.cursor.absIndex}`);
    await key('Escape');
  });

  // ---------------------------------------------------------------- T25 visual flash
  await step('T25 flash inside visual mode extends the selection', async () => {
    await boot();
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click p1');
    await key('v'); await key('l'); await key('l');
    let s = await state();
    const anchor = s.visual.anchorAbs;
    const span0 = s.visual.span;
    await key('s');
    s = await waitState((s) => s.mode === 'flash' && s.flash, 3000, 'visual s');
    assert(s.flash.returnMode === 'visual', `returnMode ${s.flash.returnMode}`);
    await key('Escape');
    s = await state();
    assert(s.mode === 'visual' && s.visual.anchorAbs === anchor && s.visual.span === span0,
      `Escape from visual flash -> mode=${s.mode} anchor=${s.visual && s.visual.anchorAbs}`);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'visual s again');
    await page.keyboard.type('gamma', { delay: 50 });
    s = await waitState((s) => s.flash && s.flash.query === 'gamma' && s.flash.hints.length >= 1, 3000, 'gamma');
    await key(s.flash.hints[0].label);
    s = await waitState((s) => s.mode === 'visual', 3000, 'visual jump');
    assert(s.visual.anchorAbs === anchor, `anchor changed ${anchor} -> ${s.visual.anchorAbs}`);
    assert(s.visual.span > span0, `span ${span0} -> ${s.visual.span}`);
    assert(s.cursor.text.includes('gamma'), `cursor line ${JSON.stringify(s.cursor.text)}`);
    const expected = s.visual.selectedText;
    await key('y');
    await waitState((s) => s.mode === 'normal', 2000, 'y after visual flash');
    assert(await page.evaluate(() => navigator.clipboard.readText()) === expected,
      'clipboard != visual-flash selectedText');
  });

  // ---------------------------------------------------------------- T26 Korean flash
  await step('T26 Korean flash query (insertText + IME composition)', async () => {
    await boot();
    await page.locator('#p-ko').click({ position: { x: 4, y: 10 } });
    let s = await waitState((s) => s.cursor.text.includes('플래시 한글'), 3000, 'click Korean p');
    await key('s');
    await waitState((s) => s.mode === 'flash' && s.flash, 2000, 'flash');
    await page.keyboard.insertText('플래시');
    s = await waitState((s) => s.flash && s.flash.query === '플래시', 3000, 'Korean insertText');
    assert(s.flash.matchCount === 2, `Korean matchCount ${s.flash.matchCount}`);
    assert(s.flash.hints.length === 2, `Korean hints ${s.flash.hints.length}`);
    assert(s.flash.hints[0].text === '플래시', `hint text ${JSON.stringify(s.flash.hints[0].text)}`);
    await key(s.flash.hints[0].label);
    s = await waitState((s) => s.mode === 'normal', 2000, 'Korean jump');
    assert(s.cursor.text.includes('플래시') && s.cursor.char === '플',
      `Korean jump -> ${JSON.stringify(s.cursor.char)} ${JSON.stringify(s.cursor.text)}`);

    // Real IME composition (Hangul syllables assembled through composition events).
    await boot();
    await page.locator('#p-ko').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('플래시 한글'), 3000, 'click Korean p again');
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash again');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '플', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(150);
    await cdp.send('Input.imeSetComposition', { text: '플래', selectionStart: 2, selectionEnd: 2 });
    await page.waitForTimeout(150);
    await cdp.send('Input.insertText', { text: '플래시' });
    s = await waitState((s) => s.flash && s.flash.query === '플래시', 3000, 'IME composition');
    assert(s.flash.matchCount === 2, `IME matchCount ${s.flash.matchCount}`);
    await cdp.detach();
    await key('Escape');
  });

  // ---------------------------------------------------------------- T27 n after flash jump
  await step('T27 n repeats the last flash query after a jump', async () => {
    await boot();
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash');
    await page.keyboard.type('flash', { delay: 40 });
    let s = await waitState((s) => s.flash && s.flash.query === 'flash' && s.flash.hints.length >= 2, 3000, 'flash query');
    await key(s.flash.hints[0].label);
    s = await waitState((s) => s.mode === 'normal', 2000, 'jump');
    const before = s.cursor.absIndex;
    await key('n');
    s = await state();
    assert(s.cursor.absIndex !== before && s.cursor.text.toLowerCase().includes('flash'),
      `n after flash -> abs ${before} -> ${s.cursor.absIndex} line ${JSON.stringify(s.cursor.text)}`);
  });

  await step('T8c typing a full flash word never triggers a label jump', async () => {
    await boot();
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash for full word');
    await page.keyboard.type('flash', { delay: 70 });
    const s = await waitState((s) => s.flash && s.flash.query === 'flash', 3000, 'full word query');
    assert(s.mode === 'flash', `mode ${s.mode} after typing flash (premature jump)`);
    assert(s.flash.matchCount >= 4, `flash matchCount ${s.flash.matchCount}`);
    await key('Escape');
  });

  await step('T28 IME sink stays focused outside flash and vim keys still work', async () => {
    await boot();
    let a = await activeEl();
    assert(a === 'shadow:flash-input', `sink not focused at boot: ${a}`);
    const before = (await state()).cursor.absIndex;
    await key('l');
    assert((await state()).cursor.absIndex === before + 1, 'normal key did not work with sink focused');
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash');
    await key('Escape');
    await waitState((s) => s.mode === 'normal', 2000, 'flash exit');
    a = await activeEl();
    assert(a === 'shadow:flash-input', `sink lost focus after flash exit: ${a}`);
    await page.locator('#text-input').click();
    await page.waitForTimeout(120);
    a = await activeEl();
    assert(a === 'text-input', `page input did not take focus: ${a}`);
    await page.keyboard.type('abc');
    assert((await page.locator('#text-input').inputValue()) === 'abc', 'typing in page input failed');
    await key('Escape');
    await page.waitForTimeout(200);
    a = await activeEl();
    assert(a === 'shadow:flash-input', `Escape did not return focus to the sink: ${a}`);
    const abs = (await state()).cursor.absIndex;
    await key('j');
    assert((await state()).cursor.absIndex !== abs, 'j did not work after returning to normal mode');
  });

  await step('T29 Enter clicks the element at the cursor', async () => {
    await boot();
    await page.locator('#p-click').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash for link');
    await page.keyboard.type('click link', { delay: 45 });
    let s = await waitState((s) => s.flash && s.flash.query === 'click link' && s.flash.hints.length >= 1, 3000, 'link query');
    await key(s.flash.hints[0].label);
    await waitState((s) => s.mode === 'normal', 2000, 'jump to link');
    await page.evaluate(() => { window.__clicks = []; });
    const hash0 = await page.evaluate(() => location.hash);
    await key('Enter');
    await page.waitForTimeout(200);
    let clicks = await page.evaluate(() => window.__clicks);
    assert(clicks.includes('link'), `Enter did not click the link: ${JSON.stringify(clicks)}`);
    assert((await page.evaluate(() => location.hash)) === hash0, 'link navigation was not prevented');
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash for button');
    await page.keyboard.type('click button', { delay: 45 });
    s = await waitState((s) => s.flash && s.flash.query === 'click button' && s.flash.hints.length >= 1, 3000, 'button query');
    await key(s.flash.hints[0].label);
    await waitState((s) => s.mode === 'normal', 2000, 'jump to button');
    await key('Enter');
    await page.waitForTimeout(200);
    clicks = await page.evaluate(() => window.__clicks);
    assert(clicks.includes('button'), `Enter did not click the button: ${JSON.stringify(clicks)}`);
  });

  await step('T30 gi/gI focus inputs', async () => {
    await boot();
    assert((await activeEl()) === 'shadow:flash-input', 'sink should start focused');
    await key('g'); await key('i');
    await page.waitForTimeout(200);
    assert((await activeEl()) === 'text-input', `gi focused ${await activeEl()}`);
    await key('Escape');
    await page.waitForTimeout(200);
    assert((await activeEl()) === 'shadow:flash-input', 'Escape did not blur the input');
    await key('g'); await key('I');
    await page.waitForTimeout(200);
    assert((await activeEl()) === 'text-input2', `gI focused ${await activeEl()}`);
    await key('Escape');
  });

  await step('T31 jump-list panel shows entries and gJ toggles it', async () => {
    await boot();
    await page.locator('#p1').click({ position: { x: 4, y: 12 } });
    await waitState((s) => s.cursor.text.includes('alpha beta gamma'), 3000, 'click p1');
    await key('G');
    await waitState((s) => s.cursor.lineIndex === s.index.lines - 1, 3000, 'G');
    await key('Control+o');
    let s = await waitState((s) => s.jumpList && s.jumpList.visible === true, 3000, 'jump panel visible');
    assert(s.jumpList.back.length + s.jumpList.forward.length >= 1, 'jump list is empty');
    await key('Control+i');
    s = await waitState((s) => s.jumpList && s.jumpList.back.length >= 1, 3000, 'jump list back entry');
    const panelText = await page.evaluate(() => {
      const root = document.getElementById('lazyvim-flash-host').shadowRoot;
      return root.getElementById('jump-panel')?.textContent || '';
    });
    assert(panelText.includes('alpha beta'), `jump panel text ${JSON.stringify(panelText)}`);
    await page.waitForTimeout(2300);
    s = await state();
    assert(s.jumpList && s.jumpList.visible === false, 'jump panel did not auto-hide');
    await key('g'); await key('J');
    s = await waitState((s) => s.jumpList && s.jumpList.visible === true, 2000, 'gJ show');
    await key('g'); await key('J');
    s = await waitState((s) => s.jumpList && s.jumpList.visible === false, 2000, 'gJ hide');
  });

  await step('T32 arrows/Space/Home/End keep working with the sink focused', async () => {
    await boot();
    const start = await state();
    await key('ArrowDown');
    let s = await state();
    assert(s.cursor.lineIndex > start.cursor.lineIndex, `ArrowDown line ${start.cursor.lineIndex} -> ${s.cursor.lineIndex}`);
    await key('ArrowUp');
    s = await state();
    assert(s.cursor.lineIndex === start.cursor.lineIndex, `ArrowUp -> ${s.cursor.lineIndex}`);
    await key('End');
    s = await state();
    assert(s.cursor.charIndex === s.cursor.text.length - 1, `End -> ${s.cursor.charIndex}`);
    await key('Home');
    s = await state();
    assert(s.cursor.charIndex === 0, `Home -> ${s.cursor.charIndex}`);
    const y0 = await page.evaluate(() => window.scrollY);
    await key('Space');
    await page.waitForTimeout(450);
    const y1 = await page.evaluate(() => window.scrollY);
    assert(y1 > y0 + 400, `Space scrollY ${y0} -> ${y1}`);
    await key('Shift+Space');
    await page.waitForTimeout(450);
    const y2 = await page.evaluate(() => window.scrollY);
    assert(near(y2, y0, 20), `Shift+Space scrollY ${y1} -> ${y2}`);
  });

  await step('T33 flash hints anchor on the word start and cover it', async () => {
    await boot();
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash for word anchor');
    await page.keyboard.type('las', { delay: 60 });
    let s = await waitState((s) => s.flash && s.flash.query === 'las' && s.flash.hints.length >= 1, 3000, 'las query');
    const h = s.flash.hints[0];
    const cx = h.targetRect.x + h.targetRect.width / 2;
    const cy = h.targetRect.y + h.targetRect.height / 2;
    assert(near(h.labelRect.x + 8, cx, 2), `badge x ${h.labelRect.x} not centered on target ${cx}`);
    assert(near(h.labelRect.y + 8, cy, 2), `badge y ${h.labelRect.y} not centered on target ${cy}`);
    await key(h.label);
    s = await waitState((s) => s.mode === 'normal', 2000, 'anchor jump');
    assert(s.cursor.char === 'f' && s.cursor.text.toLowerCase().includes('flash'),
      `anchor jump -> ${JSON.stringify(s.cursor.char)} ${JSON.stringify(s.cursor.text)}`);
  });

  await step('T34 Ctrl+d/u scroll the container under the cursor', async () => {
    await boot();
    await page.evaluate(() => {
      const box = document.getElementById('scroll-box');
      box.style.left = 'auto';
      box.style.right = '8px';
    });
    await page.waitForTimeout(450);
    const rows = page.locator('#scroll-box .scroll-row');
    await rows.nth(2).click();
    await waitState((s) => s.cursor.text.includes('tree row 3 alpha'), 3000, 'click scroll row');
    const y0 = await page.evaluate(() => window.scrollY);
    const t0 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    await key('Control+d');
    await page.waitForTimeout(450);
    const t1 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    const y1 = await page.evaluate(() => window.scrollY);
    assert(t1 > t0 + 50, `Ctrl+d box.scrollTop ${t0} -> ${t1}`);
    assert(y1 === y0, `Ctrl+d moved the window: ${y0} -> ${y1}`);
    let s = await state();
    assert(s.cursor.rect.x > 1000 && s.cursor.rect.y > 0 && s.cursor.rect.y < 220,
      `cursor left the box: ${JSON.stringify(s.cursor.rect)}`);
    await key('Control+u');
    await page.waitForTimeout(450);
    const t2 = await page.evaluate(() => document.getElementById('scroll-box').scrollTop);
    assert(Math.abs(t2 - t0) < 20, `Ctrl+u box.scrollTop ${t1} -> ${t2}`);
    // move to a row with enough content above/below before zz/zt/zb
    await rows.nth(19).click();
    await waitState((s) => s.cursor.text.includes('tree row 20 alpha'), 3000, 'click lower row');
    // zz/zt/zb relative to the 200px box
    await key('z'); await key('z');
    await page.waitForTimeout(350);
    s = await state();
    const cy = s.cursor.rect.y + s.cursor.rect.height / 2;
    assert(near(cy, 108, 70), `zz cursor y=${cy} (box center ~108)`);
    await key('z'); await key('t');
    await page.waitForTimeout(350);
    s = await state();
    assert(s.cursor.rect.y < 50, `zt y=${s.cursor.rect.y}`);
    await key('z'); await key('b');
    await page.waitForTimeout(350);
    s = await state();
    assert(s.cursor.rect.y > 160, `zb y=${s.cursor.rect.y}`);
    // clipped rows must not be searchable
    await page.evaluate(() => { document.getElementById('scroll-box').scrollTop = 0; });
    await page.waitForTimeout(500);
    await key('s');
    await page.waitForTimeout(150);
    await page.keyboard.type('tree row 20 alpha', { delay: 35 });
    s = await waitState((s) => s.flash && s.flash.query === 'tree row 20 alpha', 3000, 'clipped row query');
    assert(s.flash.matchCount === 0 && s.flash.hints.length === 0,
      `clipped row was indexed: ${s.flash.matchCount} matches`);
    await key('Escape');
    await key('s');
    await page.waitForTimeout(150);
    await page.keyboard.type('tree row 3 alpha', { delay: 35 });
    s = await waitState((s) => s.flash && s.flash.query === 'tree row 3 alpha', 3000, 'visible row query');
    assert(s.flash.matchCount >= 1, `visible row matchCount ${s.flash.matchCount}`);
    await key('Escape');
  });

  await step('T35 Korean IME entry/toggle matrix', async () => {
    const cdp = await context.newCDPSession(page);
    // 1) entry while composing ㄴ: must not leak the jamo into flash query
    await boot();
    assert((await activeEl()) === 'shadow:flash-input', 'sink not focused');
    await cdp.send('Input.imeSetComposition', { text: 'ㄴ', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(120);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash entry while composing');
    await cdp.send('Input.insertText', { text: 'ㄴ' });
    await page.waitForTimeout(300);
    let s = await state();
    assert(s.flash && s.flash.query === '', `entry jamo leaked: ${JSON.stringify(s.flash && s.flash.query)}`);
    await key('Escape');
    // 2) legit lone jamo typed inside flash stays in the query and pill
    await boot();
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash for jamo');
    await cdp.send('Input.imeSetComposition', { text: 'ㄴ', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(120);
    await cdp.send('Input.insertText', { text: 'ㄴ' });
    await page.waitForTimeout(300);
    s = await state();
    assert(s.flash && s.flash.query === 'ㄴ', `lone jamo dropped: ${JSON.stringify(s.flash && s.flash.query)}`);
    assert((await pillText()).includes('s: ㄴ'), `pill missing lone jamo: ${JSON.stringify(await pillText())}`);
    await key('Escape');
    // 3) real Korean composition updates query live and matches
    await boot();
    await page.locator('#p-ko').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.locator('#p-ko').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('플래시 한글'), 3000, 'click Korean p');
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash Korean');
    for (const text of ['플', '플래', '플래시']) {
      await cdp.send('Input.imeSetComposition', {
        text, selectionStart: text.length, selectionEnd: text.length,
      });
      await page.waitForTimeout(180);
      s = await state();
      assert(s.flash && s.flash.query === text, `composition ${text} -> ${JSON.stringify(s.flash && s.flash.query)}`);
    }
    await cdp.send('Input.insertText', { text: '플래시' });
    s = await waitState((s) => s.flash && s.flash.query === '플래시' && s.flash.matchCount === 2, 3000, 'Korean match');
    assert(s.flash.hints.length === 2, `Korean hints ${s.flash.hints.length}`);
    await key(s.flash.hints[0].label);
    s = await waitState((s) => s.mode === 'normal', 2000, 'Korean jump');
    assert(s.cursor.text.includes('플래시'), `Korean jump line ${JSON.stringify(s.cursor.text)}`);
    // 4) Escape during composition leaves no residue and re-entry starts empty
    await boot();
    await page.locator('#p-ko').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.locator('#p-ko').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('플래시 한글'), 3000, 'Korean p again');
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash comp escape');
    await cdp.send('Input.imeSetComposition', { text: '플', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(150);
    await key('Escape');
    s = await waitState((s) => s.mode === 'normal', 2000, 'escape composition');
    const value = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('flash-input').value);
    assert(value === '', `input value after escape ${JSON.stringify(value)}`);
    await key('s');
    s = await waitState((s) => s.mode === 'flash', 2000, 're-enter flash');
    assert(s.flash.query === '', `re-entry query ${JSON.stringify(s.flash.query)}`);
    await key('Escape');
    // 5) IME toggle keys must not be swallowed and must leave no query residue
    await boot();
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash for IME keys');
    for (const k of [
      { key: 'HangulMode', code: 'Lang1', vk: 21 },
      { key: 'Process', code: 'Lang1', vk: 21 },
      { key: 'Alt', code: 'AltRight', vk: 225 },
    ]) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
      await page.waitForTimeout(100);
    }
    s = await state();
    assert(s.mode === 'flash' && s.flash.query === '', `IME keys changed state: ${JSON.stringify(s.flash)}`);
    assert((await activeEl()) === 'shadow:flash-input', 'IME keys stole sink focus');
    await key('Escape');
    // 6) normal-mode composition is cleared, vim keys still work
    await boot();
    await cdp.send('Input.imeSetComposition', { text: 'ㄴ', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(120);
    await cdp.send('Input.insertText', { text: 'ㄴ' });
    await page.waitForTimeout(250);
    const normalValue = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('flash-input').value);
    assert(normalValue === '', `normal mode kept text ${JSON.stringify(normalValue)}`);
    const line0 = (await state()).cursor.lineIndex;
    await key('j');
    assert((await state()).cursor.lineIndex !== line0, 'vim keys broken after normal composition');
    await cdp.detach();
  });

  await step('T36 flash works inside a focus-trapped modal', async () => {
    await boot();
    await page.locator('#open-test-modal').click();
    await page.waitForTimeout(600);
    let a = await activeEl();
    assert(a === 'shadow:flash-input', `modal autofocus stole the sink: ${a}`);
    let s = await state();
    assert(s.mode === 'normal', `mode after modal open ${s.mode}`);
    assert(s.cursor.text.includes('modal') || s.cursor.text.includes('test modal heading'),
      `cursor not in modal: ${JSON.stringify(s.cursor.text)}`);
    await key('s');
    await waitState((s) => s.mode === 'flash', 3000, 'modal flash');
    await page.keyboard.type('modal alpha', { delay: 45 });
    s = await waitState((s) => s.flash && s.flash.query === 'modal alpha' && s.flash.hints.length >= 1, 3000, 'modal query');
    assert(s.flash.matchCount >= 1, `modal matchCount ${s.flash.matchCount}`);
    await page.screenshot({ path: path.join(ART, 'v4-modal-flash.png') });
    await key(s.flash.hints[0].label);
    s = await waitState((s) => s.mode === 'normal', 3000, 'modal jump');
    assert(s.cursor.text.includes('modal'), `modal jump line ${JSON.stringify(s.cursor.text)}`);
    // focus the modal input, then Escape must return to the sink despite the focus trap
    await page.locator('#modal-input').click();
    await page.waitForTimeout(150);
    a = await activeEl();
    assert(a === 'modal-input', `modal input did not take focus: ${a}`);
    await key('Escape');
    await page.waitForTimeout(350);
    a = await activeEl();
    assert(a === 'shadow:flash-input', `Escape in modal input failed: ${a}`);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'flash after modal escape');
    await key('Escape');
    await page.locator('#close-test-modal').click();
    await page.waitForTimeout(500);
    a = await activeEl();
    assert(a === 'shadow:flash-input', `sink not focused after modal close: ${a}`);
    const line0 = (await state()).cursor.lineIndex;
    await key('j');
    assert((await state()).cursor.lineIndex !== line0, 'vim keys broken after modal close');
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

  // ---------------------------------------------------------------- T37 global mode toggle
  await step('T37 global command/message toggle updates content, toast, and popup', async () => {
    await boot();
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId(EXT)}/popup/popup.html`);
    await popup.waitForSelector('#enabled', { timeout: 5000 });
    assert((await popup.textContent('#hint'))?.includes('Alt+Shift+L'), 'popup shortcut hint missing');

    let shortcut = '';
    const hasGetAll = await popup.evaluate(() => typeof chrome.commands?.getAll === 'function');
    if (hasGetAll) {
      const commands = await popup.evaluate(() => new Promise((resolve) => chrome.commands.getAll(resolve)));
      const command = commands.find((item) => item.name === 'toggle-enabled');
      assert(command, `toggle-enabled command missing: ${JSON.stringify(commands)}`);
      shortcut = command.shortcut || '';
    }
    if (!shortcut) {
      const manifest = await popup.evaluate(() => chrome.runtime.getManifest());
      const command = manifest.commands?.['toggle-enabled'];
      assert(command, 'toggle-enabled missing from manifest');
      shortcut = command.suggested_key?.default || '';
    }
    assert(/alt\s*\+\s*shift\s*\+\s*l/i.test(shortcut), `toggle shortcut is ${JSON.stringify(shortcut)}`);

    const readToggle = () => page.waitForFunction(() => {
      const el = document.getElementById('lazyvim-flash-host');
      if (!el?.dataset.vimflashState) return null;
      const toast = el.shadowRoot?.querySelector('.toast')?.textContent || '';
      if (!/^LazyVim mode (ON|OFF)$/.test(toast)) return null;
      const current = JSON.parse(el.dataset.vimflashState);
      return { enabled: current.enabled, flag: el.dataset.vimflashEnabled, toast };
    }, null, { timeout: 4000 }).then((handle) => handle.jsonValue());

    const offResponse = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'vimflash:toggle' }));
    assert(offResponse?.ok === true && offResponse.enabled === false,
      `toggle-off response ${JSON.stringify(offResponse)}`);
    const off = await readToggle();
    assert(off.enabled === false, `content still enabled after toggle: ${off.enabled}`);
    assert(off.flag === 'false', `vimflashEnabled after toggle: ${off.flag}`);
    assert(off.toast === 'LazyVim mode OFF', `toast after toggle: ${JSON.stringify(off.toast)}`);
    await popup.waitForFunction(() => document.getElementById('enabled').checked === false, null, { timeout: 3000 });

    const onResponse = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'vimflash:toggle' }));
    assert(onResponse?.ok === true && onResponse.enabled === true,
      `toggle-on response ${JSON.stringify(onResponse)}`);
    const on = await readToggle();
    assert(on.enabled === true, `content still disabled after second toggle: ${on.enabled}`);
    assert(on.flag === 'true', `vimflashEnabled after second toggle: ${on.flag}`);
    assert(on.toast === 'LazyVim mode ON', `toast after second toggle: ${JSON.stringify(on.toast)}`);
    await popup.waitForFunction(() => document.getElementById('enabled').checked === true, null, { timeout: 3000 });
    await popup.close();
    await page.bringToFront();
  });

  // ---------------------------------------------------------------- T39 toolbar badge
  await step('T39 toolbar badge mirrors the enabled state', async () => {
    await boot();
    const popup = await openPopup();
    const readBadge = () => popup.evaluate(async () => ({
      text: await chrome.action.getBadgeText({}),
      color: await chrome.action.getBadgeBackgroundColor({}),
    }));
    await popup.waitForFunction(async () => (await chrome.action.getBadgeText({})) === 'ON',
      null, { timeout: 5000 });
    const on = await readBadge();
    assert(on.text === 'ON', `initial badge text ${JSON.stringify(on.text)}`);
    assert(Array.isArray(on.color) && on.color.length >= 3,
      `badge background is not a color array: ${JSON.stringify(on.color)}`);
    assert(on.color[1] > on.color[0] && on.color[1] > on.color[2],
      `ON badge is not green: ${JSON.stringify(on.color)}`);

    const offResponse = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'vimflash:toggle' }));
    assert(offResponse?.ok === true && offResponse.enabled === false,
      `toggle-off response ${JSON.stringify(offResponse)}`);
    await waitState((s) => s.enabled === false, 4000, 'badge-off state');
    await popup.waitForFunction(async () => (await chrome.action.getBadgeText({})) === 'OFF',
      null, { timeout: 4000 });
    const off = await readBadge();
    assert(off.text === 'OFF', `badge text after toggle ${JSON.stringify(off.text)}`);
    assert(JSON.stringify(off.color) !== JSON.stringify(on.color),
      `badge background did not change: ${JSON.stringify(on.color)}`);

    const onResponse = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'vimflash:toggle' }));
    assert(onResponse?.ok === true && onResponse.enabled === true,
      `toggle-on response ${JSON.stringify(onResponse)}`);
    await waitState((s) => s.enabled === true, 4000, 'badge-on state');
    await popup.waitForFunction(async () => (await chrome.action.getBadgeText({})) === 'ON',
      null, { timeout: 4000 });
    const onAgain = await readBadge();
    assert(onAgain.text === 'ON', `badge text after re-enable ${JSON.stringify(onAgain.text)}`);
    assert(JSON.stringify(onAgain.color) === JSON.stringify(on.color),
      `badge background after re-enable ${JSON.stringify(onAgain.color)}`);
    await popup.close();
    await page.bringToFront();
  });

  // ---------------------------------------------------------------- T40 Alt+F
  await step('T40 Alt+F turns the extension on and enters flash; real inputs keep typing', async () => {
    await boot();
    const popup = await openPopup();
    await popup.evaluate(() => new Promise((resolve) =>
      chrome.storage.sync.set({ enabled: false }, resolve)));
    await waitState((s) => s.enabled === false, 4000, 'T40 disabled');
    await page.bringToFront();
    await page.mouse.click(400, 700);
    await page.waitForTimeout(80);

    await page.keyboard.press('Alt+f');
    let s = await waitState((st) => st.enabled === true && st.mode === 'flash',
      4000, 'T40 Alt+F on + flash');
    const stored = await popup.evaluate(() => new Promise((resolve) =>
      chrome.storage.sync.get('enabled', resolve)));
    assert(stored?.enabled === true, `storage after Alt+F ${JSON.stringify(stored)}`);

    await page.keyboard.type('fla', { delay: 40 });
    s = await waitState((st) => st.flash && st.flash.query === 'fla', 3000, 'T40 Alt+F query');
    assert(s.flash.matchCount >= 3, `matchCount after fla: ${s.flash.matchCount}`);
    await key('Escape');
    await waitState((st) => st.mode === 'normal', 3000, 'T40 escape');

    await page.keyboard.press('Alt+f');
    await waitState((st) => st.mode === 'flash', 3000, 'T40 Alt+F while enabled');
    await key('Escape');
    await waitState((st) => st.mode === 'normal', 3000, 'T40 second escape');

    const input = page.locator('#text-input');
    await input.click();
    const valueBefore = await input.inputValue();
    await page.keyboard.press('Alt+f');
    await page.waitForTimeout(250);
    s = await state();
    assert(s.mode === 'normal', `Alt+F while editing changed mode: ${s.mode}`);
    assert((await input.inputValue()) === valueBefore, 'Alt+F changed the input value');
    await popup.close();
    await page.bringToFront();
  });

  // ---------------------------------------------------------------- T41 OFF toast
  await step('T41 toggle toast is visible while the overlay is OFF', async () => {
    await boot();
    const popup = await openPopup();
    const setStoredEnabled = (enabled) => popup.evaluate((value) => new Promise((resolve) =>
      chrome.storage.sync.set({ enabled: value }, resolve)), enabled);
    const toastInfo = () => page.evaluate(() => {
      const root = document.getElementById('lazyvim-flash-host').shadowRoot;
      const toast = root.querySelector('.toast');
      const style = getComputedStyle(toast);
      const rect = toast.getBoundingClientRect();
      return {
        text: toast.textContent,
        hidden: toast.hidden,
        display: style.display,
        width: rect.width,
      };
    });
    const waitToastText = (text, timeout) => page.waitForFunction((expected) => {
      const root = document.getElementById('lazyvim-flash-host').shadowRoot;
      return root.querySelector('.toast')?.textContent === expected;
    }, text, { timeout });

    await setStoredEnabled(false);
    await page.bringToFront();
    await waitState((s) => s.enabled === false, 4000, 'T41 disabled');
    await waitToastText('LazyVim mode OFF', 3000);
    const layerHidden = await page.evaluate(() =>
      document.getElementById('lazyvim-flash-host').shadowRoot.getElementById('layer').hidden);
    assert(layerHidden === true, 'layer should be hidden while disabled');
    const offToast = await toastInfo();
    assert(offToast.text === 'LazyVim mode OFF', `OFF toast text ${JSON.stringify(offToast.text)}`);
    assert(offToast.hidden === false && offToast.display !== 'none' && offToast.width > 0,
      `OFF toast is not visible: ${JSON.stringify(offToast)}`);

    await page.waitForFunction(() => {
      const root = document.getElementById('lazyvim-flash-host').shadowRoot;
      return root.querySelector('.toast')?.hidden === true;
    }, null, { timeout: 4000 });

    await setStoredEnabled(true);
    await page.bringToFront();
    await waitState((s) => s.enabled === true, 4000, 'T41 enabled');
    await waitToastText('LazyVim mode ON', 3000);
    const onToast = await toastInfo();
    assert(onToast.text === 'LazyVim mode ON', `ON toast text ${JSON.stringify(onToast.text)}`);
    assert(onToast.hidden === false && onToast.display !== 'none' && onToast.width > 0,
      `ON toast is not visible: ${JSON.stringify(onToast)}`);
    await popup.close();
    await page.bringToFront();
  });

  // ---------------------------------------------------------------- T42 persistent state badge
  await step('T42 persistent status badge stays visible ON and OFF', async () => {
    await boot();
    const readBadge = () => page.evaluate(() => {
      const root = document.getElementById('lazyvim-flash-host').shadowRoot;
      const badge = root.querySelector('.state-badge');
      if (!badge) return null;
      const layer = root.getElementById('layer');
      const style = getComputedStyle(badge);
      const rect = badge.getBoundingClientRect();
      return {
        text: badge.textContent,
        state: badge.dataset.state,
        outsideLayer: !layer.contains(badge),
        layerHidden: layer.hidden,
        display: style.display,
        opacity: Number(style.opacity),
        width: rect.width,
        rightGap: window.innerWidth - rect.right,
        bottomGap: window.innerHeight - rect.bottom
      };
    });

    let badge = await readBadge();
    assert(badge, 'state badge is missing');
    assert(badge.outsideLayer, 'state badge is inside #layer');
    assert(badge.text === 'LazyVim ON', `ON badge text ${JSON.stringify(badge.text)}`);
    assert(badge.state === 'on', `ON badge data-state ${JSON.stringify(badge.state)}`);
    assert(badge.display !== 'none' && badge.width > 0,
      `ON badge is not visible: ${JSON.stringify(badge)}`);
    assert(badge.opacity > 0.1 && badge.opacity < 0.7, `ON badge opacity ${badge.opacity}`);
    assert(badge.rightGap >= 0 && badge.rightGap <= 30,
      `ON badge right gap ${badge.rightGap}px from viewport edge`);
    assert(badge.bottomGap >= 0 && badge.bottomGap <= 30,
      `ON badge bottom gap ${badge.bottomGap}px from viewport edge`);

    const popup = await openPopup();
    const toggle = () => popup.evaluate(() => chrome.runtime.sendMessage({ type: 'vimflash:toggle' }));
    const offResponse = await toggle();
    assert(offResponse?.ok === true && offResponse.enabled === false,
      `T42 toggle-off response ${JSON.stringify(offResponse)}`);
    await page.bringToFront();
    await waitState((s) => s.enabled === false, 4000, 'T42 disabled');
    badge = await readBadge();
    assert(badge.layerHidden === true, '#layer should be hidden while disabled');
    assert(badge.text === 'LazyVim OFF', `OFF badge text ${JSON.stringify(badge.text)}`);
    assert(badge.state === 'off', `OFF badge data-state ${JSON.stringify(badge.state)}`);
    assert(badge.display !== 'none' && badge.width > 0,
      `OFF badge is not visible: ${JSON.stringify(badge)}`);
    assert(badge.opacity < 0.8, `OFF badge opacity ${badge.opacity}`);

    const onResponse = await toggle();
    assert(onResponse?.ok === true && onResponse.enabled === true,
      `T42 toggle-on response ${JSON.stringify(onResponse)}`);
    await page.bringToFront();
    await waitState((s) => s.enabled === true, 4000, 'T42 enabled');
    badge = await readBadge();
    assert(badge.text === 'LazyVim ON', `badge after re-enable ${JSON.stringify(badge.text)}`);
    assert(badge.state === 'on', `badge data-state after re-enable ${JSON.stringify(badge.state)}`);
    assert(badge.layerHidden !== true, '#layer should be visible again');
    await popup.close();
    await page.bringToFront();
  });

  // ---------------------------------------------------------------- T43 pre-entry composition
  await step('T43 pre-entry composition does not leak into flash query', async () => {
    await boot();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(120);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'T43 entry while composing');
    await cdp.send('Input.insertText', { text: '한' });
    await page.waitForTimeout(300);
    let s = await state();
    assert(s.flash && s.flash.query === '',
      `pre-entry composition leaked: ${JSON.stringify(s.flash && s.flash.query)}`);
    const pill = await pillText();
    assert(pill.startsWith('s: ') && !pill.includes('한'), `pre-entry pill ${JSON.stringify(pill)}`);
    await key('Escape');
    // entry residual jamo is still cleared
    await boot();
    await cdp.send('Input.imeSetComposition', { text: 'ㄴ', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(120);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'T43 entry jamo');
    await cdp.send('Input.insertText', { text: 'ㄴ' });
    await page.waitForTimeout(300);
    s = await state();
    assert(s.flash && s.flash.query === '',
      `entry residual leaked: ${JSON.stringify(s.flash && s.flash.query)}`);
    await key('Escape');
    await cdp.detach();
  });

  // ---------------------------------------------------------------- T44 immediate first jamo
  await step('T44 first jamo right after entry is kept', async () => {
    await boot();
    const cdp = await context.newCDPSession(page);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'T44 flash');
    await page.waitForTimeout(100);
    await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
    await page.waitForTimeout(120);
    await cdp.send('Input.insertText', { text: 'ㅎ' });
    await page.waitForTimeout(300);
    const s = await state();
    assert(s.flash && s.flash.query === 'ㅎ',
      `first jamo dropped: ${JSON.stringify(s.flash && s.flash.query)}`);
    assert((await pillText()).includes('s: ㅎ'),
      `pill missing first jamo: ${JSON.stringify(await pillText())}`);
    await key('Escape');
    await cdp.detach();
  });

  // ---------------------------------------------------------------- T45 pill during composition
  await step('T45 pill tracks live IME composition', async () => {
    await boot();
    await page.locator('#p-ko').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.locator('#p-ko').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('플래시 한글'), 3000, 'T45 Korean p');
    const cdp = await context.newCDPSession(page);
    await key('s');
    await waitState((s) => s.mode === 'flash', 2000, 'T45 flash');
    let s;
    for (const text of ['플', '플래', '플래시']) {
      await cdp.send('Input.imeSetComposition', {
        text, selectionStart: text.length, selectionEnd: text.length,
      });
      await page.waitForTimeout(180);
      s = await state();
      assert(s.flash && s.flash.composing === true,
        `T45 composing false at ${text}: ${JSON.stringify(s.flash && s.flash.composing)}`);
      assert(s.flash && s.flash.query === text,
        `T45 query ${JSON.stringify(s.flash && s.flash.query)} != ${text}`);
      const pill = await pillText();
      assert(pill.includes(`s: ${text}`), `T45 pill at ${text}: ${JSON.stringify(pill)}`);
    }
    await cdp.send('Input.insertText', { text: '플래시' });
    await waitState((s) => s.flash && s.flash.query === '플래시' && s.flash.matchCount === 2,
      3000, 'T45 commit');
    await key('Escape');
    await cdp.detach();
  });

  // ---------------------------------------------------------------- T46 g prefix menu
  await step('T46 g prefix menu', async () => {
    await boot();
    await key('g');
    await waitState((s) => s.prefix === 'g', 2000, 'T46 g prefix');
    let panel = await prefixPanelInfo();
    assert(panel, 'prefix panel is missing');
    assert(panel.hidden === false, 'prefix panel is hidden on g');
    assert(panel.display !== 'none', `prefix panel display ${panel.display}`);
    assert(panel.width > 100, `prefix panel width ${panel.width}`);
    for (const keyLabel of ['gg', 'ge', 'gE', 'g_', 'gJ', 'gf', 'gF', 'gi', 'gI']) {
      assert(panel.text.includes(keyLabel), `prefix panel text missing ${keyLabel}: ${JSON.stringify(panel.text)}`);
    }
    assert(panel.viewportWidth - panel.right <= 30,
      `prefix panel right gap ${panel.viewportWidth - panel.right}px`);
    const panelBottomGap = panel.viewportHeight - panel.bottom;
    assert(panelBottomGap >= 30 && panelBottomGap <= 90,
      `prefix panel bottom gap ${panelBottomGap}px`);
    assert(panel.bottom <= panel.badgeTop,
      `prefix panel bottom ${panel.bottom} overlaps badge top ${panel.badgeTop}`);
    assert(panel.pointerEvents === 'none', `prefix panel pointer-events ${panel.pointerEvents}`);

    await key('g');
    let s = await waitState((st) => st.prefix === '' && st.lastAction === 'move', 2000, 'T46 gg');
    assert(s.mode === 'normal', `T46 gg mode ${s.mode}`);
    assert(s.cursor.lineIndex === 0, `T46 gg line ${s.cursor.lineIndex}`);
    panel = await prefixPanelInfo();
    assert(panel.hidden === true && panel.display === 'none',
      `prefix panel after gg: hidden=${panel.hidden} display=${panel.display}`);

    await key('g');
    await waitState((st) => st.prefix === 'g', 2000, 'T46 second g prefix');
    await key('Escape');
    s = await waitState((st) => st.prefix === '' && st.mode === 'normal', 2000, 'T46 escape');
    panel = await prefixPanelInfo();
    assert(panel.hidden === true && panel.display === 'none',
      `prefix panel after Escape: hidden=${panel.hidden} display=${panel.display}`);

    await key('g');
    await waitState((st) => st.prefix === 'g', 2000, 'T46 third g prefix');
    await key('x');
    s = await waitState((st) => st.prefix === '' && st.mode === 'normal', 2000, 'T46 invalid');
    panel = await prefixPanelInfo();
    assert(panel.hidden === true && panel.display === 'none',
      `prefix panel after invalid key: hidden=${panel.hidden} display=${panel.display}`);
  });

  // ---------------------------------------------------------------- T47 z/char prefix menu
  await step('T47 z/char prefix menu', async () => {
    await boot();
    await page.locator('#p-sent').click({ position: { x: 4, y: 10 } });
    await waitState((s) => s.cursor.text.includes('Alpha one'), 3000, 'T47 click p-sent');

    await key('z');
    await waitState((s) => s.prefix === 'z', 2000, 'T47 z prefix');
    let panel = await prefixPanelInfo();
    assert(panel && panel.hidden === false && panel.display !== 'none',
      `z prefix panel not visible: ${JSON.stringify(panel)}`);
    for (const entry of ['zz', 'zt', 'zb']) {
      assert(panel.text.includes(entry), `z prefix panel missing ${entry}: ${JSON.stringify(panel.text)}`);
    }

    await key('z');
    let s = await waitState((st) => st.prefix === '' && st.lastAction === 'scroll', 3000, 'T47 zz');
    panel = await prefixPanelInfo();
    assert(panel.hidden === true && panel.display === 'none',
      `z prefix panel after zz: hidden=${panel.hidden} display=${panel.display}`);
    const yCenter = s.cursor.rect.y + s.cursor.rect.height / 2;
    assert(near(yCenter, 360, 90), `zz cursor y=${yCenter}`);

    await key('f');
    s = await waitState((st) => st.prefix === 'f', 2000, 'T47 f prefix');
    panel = await prefixPanelInfo();
    assert(panel && panel.hidden === false && panel.display !== 'none' && panel.width > 0,
      `f prefix panel not visible: ${JSON.stringify(panel)}`);
    assert(/find|char/i.test(panel.text), `f prefix panel text ${JSON.stringify(panel.text)}`);

    await key('Escape');
    await waitState((st) => st.prefix === '' && st.mode === 'normal', 2000, 'T47 f escape');
    panel = await prefixPanelInfo();
    assert(panel.hidden === true && panel.display === 'none',
      `f prefix panel after Escape: hidden=${panel.hidden} display=${panel.display}`);
  });

  // ---------------------------------------------------------------- T48 all remaining prefix menus
  await step('T48 every remaining two-step prefix shows a menu', async () => {
    await boot();
    const cases = [
      ['F', /find character/i],
      ['t', /till character/i],
      ['T', /till character/i],
      ['m', /set mark/i],
      ["'", /jump to mark/i],
      ['`', /jump to mark/i],
    ];
    for (const [prefix, needle] of cases) {
      await key(prefix);
      await waitState((st) => st.prefix === prefix, 2000, `T48 ${prefix} prefix`);
      const panel = await prefixPanelInfo();
      assert(panel && panel.hidden === false && panel.display !== 'none' && panel.width > 0,
        `${prefix} prefix panel not visible: ${JSON.stringify(panel)}`);
      assert(needle.test(panel.text), `${prefix} prefix panel text ${JSON.stringify(panel.text)}`);
      await key('Escape');
      await waitState((st) => st.prefix === '' && st.mode === 'normal', 2000, `T48 ${prefix} escape`);
      const hidden = await prefixPanelInfo();
      assert(hidden.hidden === true && hidden.display === 'none',
        `${prefix} prefix panel after Escape: hidden=${hidden.hidden} display=${hidden.display}`);
    }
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
