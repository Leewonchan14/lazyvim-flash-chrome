// Performance E2E: real Chromium with the unpacked extension on heavy pages.
// Run: cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = ROOT;
const CHROME = process.env.CHROME_PATH || '/home/ubuntu/.hermes/tools/chromium-1208/chrome-linux/chrome';
const PORT = Number(process.env.PORT || 8981);
const BASE = `http://127.0.0.1:${PORT}`;

const UNIT = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega ';
let heavyText = '';
while (heavyText.length < 28000) heavyText += UNIT;
heavyText = heavyText.slice(0, 28000);

function repeatTo(length) {
  let text = '';
  while (text.length < length) text += UNIT;
  return text.slice(0, length);
}
const truncateTexts = [repeatTo(29000), repeatTo(16000), repeatTo(8000)];

const SIDEBAR_CSS = `
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; }
  body { overflow: hidden; }
  #sidebar {
    position: fixed; left: 0; top: 0; width: 240px; height: 100vh;
    box-sizing: border-box; padding: 10px; overflow: hidden;
    background: #ececec; color: #111;
    font: 12px/16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  #status { margin-bottom: 6px; }
  #list { list-style: none; margin: 0; padding: 0; }
  #list li { height: 16px; line-height: 16px; overflow: hidden; white-space: nowrap; }
`;

const SIDEBAR_HTML = `<aside id="sidebar">
  <div id="status">status 0</div>
  <ul id="list"></ul>
</aside>`;

const SIDEBAR_SCRIPT = `
  const list = document.getElementById('list');
  function makeRow(label) {
    const li = document.createElement('li');
    li.textContent = label;
    return li;
  }
  for (let i = 1; i <= 40; i += 1) list.append(makeRow('row ' + i + ' item'));
  let tick = 0;
  setInterval(() => {
    tick += 1;
    list.prepend(makeRow('row new ' + tick + ' item'));
    while (list.children.length > 40) list.lastElementChild.remove();
    document.getElementById('status').textContent = 'status ' + tick + ' updated';
  }, 700);
`;

const HEAVY_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>LazyVim Flash perf fixture</title>
<style>
  ${SIDEBAR_CSS}
  #heavy {
    position: absolute; left: 260px; top: 20px;
    width: 900px; height: 800px; box-sizing: border-box; padding: 4px;
    overflow: auto; white-space: pre-wrap; border: 1px solid #bbb;
    font: 13px/18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
</style>
</head>
<body>
${SIDEBAR_HTML}
<div id="heavy"></div>
<script>
  const heavy = document.getElementById('heavy');
  heavy.textContent = ${JSON.stringify(heavyText)};
  ${SIDEBAR_SCRIPT}
</script>
</body>
</html>`;

const TRUNCATE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>LazyVim Flash truncate perf fixture</title>
<style>
  ${SIDEBAR_CSS}
  #row {
    position: absolute; left: 260px; top: 20px;
    display: flex; gap: 12px; align-items: flex-start;
  }
  .truncate {
    display: block; flex: 0 0 auto;
    width: 152px; height: 20px; line-height: 20px;
    overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
    background: #fafafa; border: 1px solid #ddd; box-sizing: border-box;
    font: 12px/20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
</style>
</head>
<body>
${SIDEBAR_HTML}
<div id="row"></div>
<script>
  const texts = ${JSON.stringify(truncateTexts)};
  const row = document.getElementById('row');
  for (const value of texts) {
    const span = document.createElement('span');
    span.className = 'truncate';
    span.textContent = value;
    row.append(span);
  }
  ${SIDEBAR_SCRIPT}
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  if (req.url === '/heavy' || req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(HEAVY_HTML);
    return;
  }
  if (req.url === '/truncate') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(TRUNCATE_HTML);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
});
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vimflash-perf-'));
let context = null;
const output = { heavy: null, truncate: null };
let activeResult = null;
let exitCode = 1;

function newResult() {
  return {
    longtaskCount: 0,
    longtaskMaxMs: 0,
    longtaskTotalMs: 0,
    indexChars: 0,
    indexLines: 0,
    searchMatchCount: 0,
    failures: [],
    errors: [],
  };
}

// Independent visible-match oracle: walks text nodes in the page (main world),
// computes the 5% viewport bounds intersected with ancestor overflow clips, finds
// the visibly laid out characters with Range rects, and counts non-overlapping
// case-insensitive matches of the query that lie in the visible area.
async function countVisibleMatches(page, query) {
  return page.evaluate((needleRaw) => {
    const needle = needleRaw.toLowerCase();
    const marginX = window.innerWidth * 0.05;
    const marginY = window.innerHeight * 0.05;
    let bounds = {
      left: -marginX,
      top: -marginY,
      right: window.innerWidth + marginX,
      bottom: window.innerHeight + marginY,
    };
    const SKIP_TAGS = new Set([
      'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE'
    ]);
    const CLIP_OVERFLOW = new Set(['auto', 'scroll', 'hidden', 'clip']);
    const range = document.createRange();
    const rangeRect = (node, start, end) => {
      try {
        range.setStart(node, start);
        range.setEnd(node, end);
        const r = range.getBoundingClientRect();
        if (!Number.isFinite(r.left) || !Number.isFinite(r.top) ||
            !Number.isFinite(r.right) || !Number.isFinite(r.bottom)) return null;
        if (r.width <= 0 && r.height <= 0) return null;
        return r;
      } catch (_) {
        return null;
      }
    };
    const intersects = (a, b) =>
      a.right >= b.left && a.left <= b.right && a.bottom >= b.top && a.top <= b.bottom;
    const clipFor = (element) => {
      let rect = { ...bounds };
      for (let el = element; el && el !== document.documentElement; el = el.parentElement) {
        if (el.id === 'lazyvim-flash-host' || el.closest('#lazyvim-flash-host')) return null;
        let style = null;
        try { style = getComputedStyle(el); } catch (_) { style = null; }
        if (!style) continue;
        if (CLIP_OVERFLOW.has(style.overflowX) || CLIP_OVERFLOW.has(style.overflowY)) {
          const box = el.getBoundingClientRect();
          rect = {
            left: Math.max(rect.left, box.left),
            top: Math.max(rect.top, box.top),
            right: Math.min(rect.right, box.right),
            bottom: Math.min(rect.bottom, box.bottom),
          };
        }
      }
      return rect;
    };
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let total = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const el = node.parentElement;
        if (!el || el.closest('#lazyvim-flash-host')) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue;
      const parent = node.parentElement;
      if (!parent) continue;
      const clip = clipFor(parent);
      if (!clip || clip.left > clip.right || clip.top > clip.bottom) continue;
      const whole = rangeRect(node, 0, text.length);
      if (!whole || !intersects(whole, clip)) continue;
      let style = null;
      try { style = getComputedStyle(parent); } catch (_) { style = null; }
      const lineHeight = Number.parseFloat(style?.lineHeight) ||
        (Number.parseFloat(style?.fontSize) || 16) * 1.2;
      const singleLine = whole.height <= lineHeight * 1.5;
      let visibleText = '';
      let visibleBase = 0;
      if (singleLine && (whole.left >= clip.left && whole.right <= clip.right &&
          whole.top >= clip.top && whole.bottom <= clip.bottom)) {
        visibleText = text;
        visibleBase = 0;
      } else if (singleLine) {
        const parts = Array.from(segmenter.segment(text), (item) => ({
          start: item.index,
          end: item.index + item.segment.length,
        }));
        if (!parts.length) continue;
        let low = 0;
        let high = parts.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          const rect = rangeRect(node, parts[mid].start, parts[mid].end);
          if (!rect || rect.right >= clip.left) high = mid;
          else low = mid + 1;
        }
        const first = low;
        low = 0;
        high = parts.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          const rect = rangeRect(node, parts[mid].start, parts[mid].end);
          if (rect && rect.left > clip.right) high = mid;
          else low = mid + 1;
        }
        const last = low - 1;
        if (first > last || first >= parts.length || last < 0) continue;
        visibleBase = parts[first].start;
        visibleText = text.slice(visibleBase, parts[last].end);
      } else {
        // Multi-line fallback: collect characters whose own Range rect is visible.
        const parts = Array.from(segmenter.segment(text), (item) => ({
          start: item.index,
          end: item.index + item.segment.length,
        }));
        let chunk = '';
        let chunkBase = 0;
        const flushChunk = () => {
          if (!chunk) return;
          const folded = chunk.toLowerCase();
          let from = 0;
          while (from <= folded.length - needle.length) {
            const at = folded.indexOf(needle, from);
            if (at < 0) break;
            from = at + needle.length;
            const r = rangeRect(node, chunkBase + at, chunkBase + at + needle.length);
            if (r && intersects(r, clip)) total += 1;
          }
          chunk = '';
        };
        for (const part of parts) {
          const rect = rangeRect(node, part.start, part.end);
          if (!rect || !intersects(rect, clip)) {
            flushChunk();
            continue;
          }
          if (!chunk) chunkBase = part.start;
          chunk += text.slice(part.start, part.end);
        }
        flushChunk();
        continue;
      }
      const folded = visibleText.toLowerCase();
      let from = 0;
      while (from <= folded.length - needle.length) {
        const at = folded.indexOf(needle, from);
        if (at < 0) break;
        from = at + needle.length;
        const r = rangeRect(node, visibleBase + at, visibleBase + at + needle.length);
        if (r && intersects(r, clip)) total += 1;
      }
    }
    return total;
  }, query);
}

try {
  context = await chromium.launchPersistentContext(profile, {
    headless: false,
    executablePath: CHROME,
    viewport: { width: 1280, height: 900 },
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
  await context.addInitScript(() => {
    window.__perfLongTasks = [];
    window.__perfObserverError = null;
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          window.__perfLongTasks.push({ startTime: entry.startTime, duration: entry.duration });
        }
      });
      observer.observe({ entryTypes: ['longtask'] });
      window.__perfObserver = observer;
    } catch (error) {
      window.__perfObserverError = String(error);
    }
  });

  const pages = context.pages();
  const page = pages[0] || (await context.newPage());
  page.on('pageerror', (error) => {
    const message = 'pageerror: ' + error.message;
    if (activeResult) activeResult.errors.push(message);
    else output.errors = (output.errors || []).concat(message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
      const value = 'console: ' + message.text();
      if (activeResult) activeResult.errors.push(value);
      else output.errors = (output.errors || []).concat(value);
    }
  });

  async function state() {
    return page.evaluate(() => {
      const el = document.getElementById('lazyvim-flash-host');
      if (!el) return null;
      try { return JSON.parse(el.dataset.vimflashState); } catch { return null; }
    });
  }
  async function waitState(pred, timeout, label) {
    const started = Date.now();
    let current = await state();
    while (!current || !pred(current)) {
      if (Date.now() - started > timeout) {
        throw new Error(`timeout waiting for ${label}; last state: ${JSON.stringify(current)?.slice(0, 700)}`);
      }
      await page.waitForTimeout(50);
      current = await state();
    }
    return current;
  }

  async function runScenario(name, url, options) {
    const result = newResult();
    activeResult = result;
    const waitTimeout = options.waitTimeout || 15000;
    await page.goto(url, { waitUntil: 'load', timeout: options.navigationTimeout || 30000 });
    await waitState((s) => s.index && s.index.chars > 0, waitTimeout, 'extension boot (index.chars > 0)');

    const bootEntries = await page.evaluate(() => (window.__perfLongTasks || []).slice());
    const bootDurations = bootEntries.map((entry) => entry.duration);
    result.bootLongtaskCount = bootDurations.length;
    result.bootLongtaskMaxMs = Math.round((bootDurations.length ? Math.max(...bootDurations) : 0) * 10) / 10;
    result.bootLongtaskTotalMs = Math.round(bootDurations.reduce((sum, value) => sum + value, 0) * 10) / 10;

    const measureStart = await page.evaluate(() => {
      window.__perfLongTasks.length = 0;
      return performance.now();
    });
    await page.waitForTimeout(5000);
    const measured = await page.evaluate((startedAt) => {
      const entries = (window.__perfLongTasks || []).filter((entry) => entry.startTime >= startedAt);
      return {
        entries,
        observerError: window.__perfObserverError || null,
      };
    }, measureStart);

    const durations = measured.entries.map((entry) => entry.duration);
    result.idleLongtaskCount = durations.length;
    result.idleLongtaskMaxMs = Math.round((durations.length ? Math.max(...durations) : 0) * 10) / 10;
    result.idleLongtaskTotalMs = Math.round(durations.reduce((sum, value) => sum + value, 0) * 10) / 10;
    // The R2 bug is in the initial indexer rebuild, which finishes just before the
    // boot state is published. The /truncate scenario therefore gates on boot plus
    // the 5s idle window; /heavy keeps its R1 post-boot-only gate.
    const gatedDurations = options.measureBoot ? bootDurations.concat(durations) : durations;
    result.longtaskCount = gatedDurations.length;
    result.longtaskMaxMs = gatedDurations.length ? Math.max(...gatedDurations) : 0;
    result.longtaskTotalMs = gatedDurations.reduce((sum, value) => sum + value, 0);
    result.longtaskMaxMs = Math.round(result.longtaskMaxMs * 10) / 10;
    result.longtaskTotalMs = Math.round(result.longtaskTotalMs * 10) / 10;
    if (measured.observerError) result.errors.push('observer: ' + measured.observerError);

    const afterMeasure = await state();
    result.indexChars = afterMeasure?.index?.chars || 0;
    result.indexLines = afterMeasure?.index?.lines || 0;

    await page.keyboard.press('s');
    await waitState((s) => s.mode === 'flash', 4000, 'flash mode');
    await page.keyboard.type('alpha', { delay: 40 });
    const searchState = await waitState(
      (s) => s.flash && s.flash.query === 'alpha',
      5000,
      'flash query alpha'
    );
    result.searchMatchCount = searchState.flash.matchCount || 0;
    await page.keyboard.press('Escape');

    if (options.oracle) {
      result.oracleMatchCount = await countVisibleMatches(page, 'alpha');
    }

    if (!(result.indexChars > 0)) result.failures.push('indexChars <= 0');
    if (!(result.searchMatchCount >= 1)) result.failures.push('searchMatchCount < 1');
    if (options.oracle && result.searchMatchCount !== result.oracleMatchCount) {
      result.failures.push(
        `searchMatchCount (${result.searchMatchCount}) != oracleMatchCount (${result.oracleMatchCount})`
      );
    }
    if (!(result.longtaskMaxMs <= 120)) result.failures.push('longtaskMaxMs > 120');
    if (!(result.longtaskTotalMs <= 500)) result.failures.push('longtaskTotalMs > 500');
    if (result.errors.length) result.failures.push('page errors');
    output[name] = result;
    activeResult = null;
    return result;
  }

  await runScenario('heavy', `${BASE}/heavy`, {
    waitTimeout: 15000,
    navigationTimeout: 30000,
  });
  await runScenario('truncate', `${BASE}/truncate`, {
    waitTimeout: 240000,
    navigationTimeout: 120000,
    oracle: true,
    measureBoot: true,
  });

  const allFailures = [output.heavy, output.truncate]
    .flatMap((r) => (r ? r.failures : ['missing result']));
  exitCode = allFailures.length ? 1 : 0;
} catch (error) {
  const message = String(error && error.stack ? error.stack : error);
  if (activeResult) {
    activeResult.errors.push(message);
    activeResult.failures.push('error');
  } else {
    output.errors = (output.errors || []).concat(message);
  }
  if (!output.heavy && activeResult) output.heavy = activeResult;
  if (!output.truncate && activeResult) output.truncate = activeResult;
  exitCode = 1;
} finally {
  if (context) await context.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
}

console.log(JSON.stringify(output));
process.exit(exitCode);
