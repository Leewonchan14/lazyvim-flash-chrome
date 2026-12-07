import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.EXT_ROOT || path.resolve(HERE, '..');
const CHROME = process.env.CHROME || '/home/ubuntu/.hermes/tools/chromium-1208/chrome-linux/chrome';
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, cur, i, all) => {
  if (cur.startsWith('--')) acc.push([cur.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
const url = args.url;
if (!url) { console.error('usage: node probe-links.mjs --url URL --out FILE [--menus]'); process.exit(2); }
const out = path.resolve(args.out || path.join(HERE, 'artifacts', 'probe.json'));
fs.mkdirSync(path.dirname(out), { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-links-'));
const errors = [];
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  executablePath: CHROME,
  viewport: { width: 1440, height: 900 },
  ignoreHTTPSErrors: true,
  locale: 'en-US',
  args: [
    `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
    '--no-sandbox', '--disable-gpu', '--no-first-run', '--disable-blink-features=AutomationControlled',
  ],
});
const page = context.pages()[0] || (await context.newPage());
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });

const state = () => page.evaluate(() => {
  const el = document.getElementById('lazyvim-flash-host');
  return el?.dataset.vimflashState ? JSON.parse(el.dataset.vimflashState) : null;
});
const waitState = async (pred, ms = 8000) => {
  const t0 = Date.now();
  let s = await state();
  while (!s || !pred(s)) {
    if (Date.now() - t0 > ms) return null;
    await page.waitForTimeout(80);
    s = await state();
  }
  return s;
};

const candidateCode = `(root) => {
  const SEL = [
    'a[href]', 'button', 'summary', 'input:not([type="hidden"])', 'textarea', 'select',
    '[role="button"]', '[role="link"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]', '[role="option"]', '[role="switch"]', '[role="tab"]',
    '[role="checkbox"]', '[onclick]', '[tabindex]'
  ].join(',');
  const INTERACTIVE = new Set(['A', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY']);
  const ROLES = new Set(['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'option', 'switch', 'tab', 'checkbox']);
  const host = document.getElementById('lazyvim-flash-host');
  const box = (el) => {
    let r = el.getBoundingClientRect();
    if ((r.width < 2 || r.height < 2) && getComputedStyle(el).display === 'contents') {
      const range = document.createRange();
      range.selectNodeContents(el);
      r = range.getBoundingClientRect();
    }
    return r;
  };
  const visible = (el) => {
    if (host && (el === host || host.contains(el))) return false;
    if (el.closest('[aria-hidden="true" i], [inert]')) return false;
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility !== 'visible' || cs.pointerEvents === 'none') return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = box(el);
    if (r.width < 2 || r.height < 2) return false;
    if (r.width * r.height > innerWidth * innerHeight * 0.85) return false;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return false;
    return true;
  };
  const all = [...root.querySelectorAll(SEL)].filter(visible);
  const set = new Set(all);
  const inner = new Set();
  for (const el of all) for (const child of el.querySelectorAll(SEL)) if (set.has(child)) inner.add(el);
  const usable = all.filter((el) => {
    if (inner.has(el)) return false;
    const tag = el.tagName;
    const role = (el.getAttribute('role') || '').toLowerCase();
    return INTERACTIVE.has(tag) || ROLES.has(role) || el.hasAttribute('onclick');
  });
  const text = (el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') ||
    el.value || el.placeholder || '').replace(/\\s+/g, ' ').trim().slice(0, 90);
  return usable.map((el, i) => {
    const r = box(el);
    const cs = getComputedStyle(el);
    return {
      id: i,
      tag: el.tagName,
      role: el.getAttribute('role'),
      type: el.getAttribute('type'),
      text: text(el),
      aria: el.getAttribute('aria-label'),
      href: el.getAttribute('href'),
      display: cs.display,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom },
      inMenu: !!el.closest('[role="menu"], [role="dialog"], [data-testid*="menu" i]'),
      tabindex: el.getAttribute('tabindex'),
      className: (el.className || '').toString().slice(0, 80),
    };
  });
}`;

const getCandidates = async () => page.evaluate((code) => {
  const fn = eval(`(${code})`);
  return fn(document.body);
}, candidateCode);

const dismissCookies = async () => {
  const selectors = [
    '#onetrust-accept-btn-handler',
    '[data-testid="cookie-policy-manage-dialog-accept-button"]',
    'button[aria-label*="Accept all" i]',
    'button[aria-label*="Accept" i]',
    'button[aria-label*="모두 동의" i]',
    'button[aria-label*="동의" i]',
  ];
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    try {
      if (await loc.isVisible({ timeout: 250 })) { await loc.click({ timeout: 800 }); await page.waitForTimeout(300); }
    } catch {}
  }
  const texts = ['Accept all', 'Accept All', '모두 동의', '동의', 'I agree', 'Got it'];
  for (const t of texts) {
    try {
      const loc = page.getByRole('button', { name: t, exact: true }).first();
      if (await loc.isVisible({ timeout: 150 })) { await loc.click({ timeout: 600 }); await page.waitForTimeout(250); }
    } catch {}
  }
};

const rectMatch = (a, b) => {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const inter = w * h;
  const minArea = Math.min(a.width * a.height || 1, b.width * b.height || 1);
  return inter / minArea >= 0.6 ||
    (Math.abs(a.left - b.left) <= 3 && Math.abs(a.top - b.top) <= 3 &&
     Math.abs(a.width - b.width) <= 3 && Math.abs(a.height - b.height) <= 3);
};

const audit = async (label) => {
  const s = await waitState((st) => st.mode === 'normal', 3000);
  if (!s) return { label, error: 'no normal state' };
  await page.evaluate(() => { const el = document.activeElement; if (el && el.blur) el.blur(); });
  await page.keyboard.press('g');
  await page.keyboard.press('f');
  const links = await waitState((st) => st.mode === 'links', 3000);
  if (!links) return { label, error: 'links mode did not open' };
  const candidates = await getCandidates();
  const items = links.links.items || [];
  const cursor = links.cursor && links.cursor.rect
    ? { x: links.cursor.rect.x + links.cursor.rect.width / 2, y: links.cursor.rect.y + links.cursor.rect.height / 2 }
    : { x: 0, y: 0 };
  const ranked = candidates.map((c) => ({
    ...c,
    distance: Math.hypot(c.rect.left + c.rect.width / 2 - cursor.x, c.rect.top + c.rect.height / 2 - cursor.y),
    hinted: items.some((it) => {
      if (!it.rect) return false;
      const r = it.rect;
      const hr = {
        left: r.x, top: r.y, width: r.width, height: r.height,
        right: r.x + r.width, bottom: r.y + r.height,
      };
      if (rectMatch(c.rect, hr)) return true;
      const hx = hr.left + hr.width / 2;
      const hy = hr.top + hr.height / 2;
      const inside = hx >= c.rect.left - 2 && hx <= c.rect.right + 2 &&
        hy >= c.rect.top - 2 && hy <= c.rect.bottom + 2;
      const ct = (c.text || '').toLowerCase();
      const ht = (it.text || '').toLowerCase();
      return inside && !!ct && !!ht && (ct.includes(ht) || ht.includes(ct));
    }),
  })).sort((a, b) => a.distance - b.distance);
  const missing = ranked.filter((c) => !c.hinted);
  const nearest52 = ranked.slice(0, 52);
  const missingNearest = nearest52.filter((c) => !c.hinted);
  const unlabeled = ranked.filter((c) => !c.text && !c.aria && !c.href);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const slim = (c) => ({
    tag: c.tag, role: c.role, type: c.type, text: c.text, aria: c.aria, href: c.href,
    display: c.display, tabindex: c.tabindex, inMenu: c.inMenu,
    rect: [Math.round(c.rect.left), Math.round(c.rect.top), Math.round(c.rect.width), Math.round(c.rect.height)],
    distance: Math.round(c.distance),
  });
  return {
    label,
    candidates: candidates.length,
    hints: items.length,
    missing: missing.length,
    missingNearest: missingNearest.length,
    overflow: Math.max(0, ranked.length - 52),
    unlabeled: unlabeled.length,
    menuItems: ranked.filter((c) => c.inMenu).length,
    menuHinted: ranked.filter((c) => c.inMenu && c.hinted).length,
    menuExamples: ranked.filter((c) => c.inMenu).slice(0, 10).map((c) => ({ ...slim(c), hinted: c.hinted })),
    examples: missingNearest.slice(0, 20).map(slim),
    overflowExamples: ranked.slice(52, 60).map(slim),
  };
};

let load = { ok: false };
try {
  const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  load = { ok: true, status: resp ? resp.status() : null, url: page.url() };
} catch (e) {
  load = { ok: false, error: String(e).slice(0, 300), url: page.url() };
}
await page.waitForTimeout(1800);
await dismissCookies();
const booted = await waitState((s) => s.mode === 'normal' && s.cursor && s.cursor.rect && s.cursor.rect.width > 0, 10000);
const result = {
  url, finalUrl: page.url(), title: await page.title().catch(() => ''), load,
  booted: !!booted, viewport: await page.evaluate(() => ({ w: innerWidth, h: innerHeight, scrollY })),
  errors: errors.slice(0, 8),
  audits: [],
};
if (booted) {
  result.audits.push(await audit('top'));
  if (args.menus) {
    const triggers = await page.evaluate(() => {
      const host = document.getElementById('lazyvim-flash-host');
      const sel = '[aria-haspopup="menu" i], [aria-haspopup="true"], button[aria-label*="more" i], button[aria-label*="menu" i], [role="button"][aria-label*="more" i]';
      return [...document.querySelectorAll(sel)].filter((el) => {
        if (host && host.contains(el)) return false;
        if (el.closest('[aria-hidden="true" i], [inert]')) return false;
        if (el.matches(':disabled')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      }).slice(0, 2).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: (el.getAttribute('aria-label') || el.innerText || '').trim().slice(0, 50) };
      });
    });
    for (const trigger of triggers) {
      try {
        const before = page.url();
        await page.mouse.click(trigger.x, trigger.y);
        await page.waitForTimeout(500);
        if (page.url() !== before) { result.audits.push({ label: `menu:${trigger.label}`, error: 'navigated to ' + page.url() }); continue; }
        result.audits.push(await audit(`menu:${trigger.label}`));
        await page.keyboard.press('Escape');
        await page.waitForTimeout(250);
      } catch (e) {
        result.audits.push({ label: `menu:${trigger.label}`, error: String(e).slice(0, 200) });
      }
    }
  }
}
result.screenshot = out.replace(/\.json$/, '.png');
await page.screenshot({ path: result.screenshot }).catch(() => {});
fs.writeFileSync(out, JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  url: result.finalUrl, title: result.title, load: result.load, booted: result.booted,
  audits: result.audits.map((a) => ({ label: a.label, candidates: a.candidates, hints: a.hints,
    missingNearest: a.missingNearest, overflow: a.overflow, menuItems: a.menuItems, menuHinted: a.menuHinted,
    error: a.error })),
  out, screenshot: result.screenshot,
}, null, 2));
await context.close().catch(() => {});
