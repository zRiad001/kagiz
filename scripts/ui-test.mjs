// Drives the real app (Electron, off-screen) against the running dev server and
// reports what happened. Needs `npm run dev` (http://localhost:5273) to be up.
//
//   node scripts/ui-test.mjs steps.json
//
// steps.json is an array; each step is one of:
//   { "eval": "<js, may use await and the T helpers>" }   -> prints the returned value
//   { "click": [x, y] }            real mouse click at window coordinates (CSS px)
//   { "drag": [x1, y1, x2, y2] }   real mouse drag, moved in small steps
//   { "key": "Escape" }            real key press; { "key": "s", "ctrl": true, "shift": true }
//   { "type": "hello" }            types text into the focused element
//   { "wait": 500 }                milliseconds
//   { "shot": "out.png" }          screenshot, saved next to steps.json (then Read the PNG)
//
// Inside eval, `T` offers:
//   T.s()                    store state (useStore.getState())
//   T.run('watermark.add')   start a registered command by id (returns after 0.3 s; it does not wait for a dialog to close)
//   T.q(sel), T.qa(sel)      querySelector / querySelectorAll as array
//   T.click(selOrEl)         el.click() then a short pause
//   T.clickText('Add watermark')  click the first visible button/menu item with exactly this text
//   T.fill(selOrEl, value)   set an <input>/<textarea>/<select> the way React notices
//   T.waitFor(sel, ms)       wait until an element exists
//   T.rect(selOrEl)          { x, y, w, h } for real mouse steps
//   T.sleep(ms)
//   T.pdf()                  bytes of the document as Save would write it
//   T.lib()                  the pdf-lib module, to inspect bytes: (await T.lib()).PDFDocument.load(...)
// The window is 1320 x 880. The app starts with the built-in six-page sample open (?demo).
// Console errors and uncaught exceptions are printed at the end as "PAGE ERRORS".
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stepsPath = resolve(process.argv[2] ?? '');
const steps = JSON.parse(readFileSync(stepsPath, 'utf8'));
const outDir = dirname(stepsPath);
const port = 9400 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'kagiz-test-'));
const electron = createRequire(import.meta.url)('electron');

// Tests must never make a sound: speech is switched off before anything else runs.
const HELPERS = `try { speechSynthesis.cancel(); speechSynthesis.speak = () => {}; } catch {}
window.T = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  s: () => window.kagiz.store.getState(),
  q: (sel) => document.querySelector(sel),
  qa: (sel) => Array.from(document.querySelectorAll(sel)),
  el: (x) => (typeof x === 'string' ? document.querySelector(x) : x),
  async click(x) { const el = T.el(x); if (!el) throw new Error('not found: ' + x); el.click(); await T.sleep(200); },
  async clickText(text) {
    const el = T.qa('button, [role=menuitem], [role=tab], [role=option]').find((b) => b.textContent.trim() === text && b.offsetParent !== null);
    if (!el) throw new Error('no visible control with text: ' + text);
    el.click(); await T.sleep(200);
  },
  async fill(x, value) {
    const el = T.el(x); if (!el) throw new Error('not found: ' + x);
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(value));
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    await T.sleep(50);
  },
  async waitFor(sel, ms = 5000) {
    const t0 = Date.now();
    while (!document.querySelector(sel)) { if (Date.now() - t0 > ms) throw new Error('timed out waiting for ' + sel); await T.sleep(50); }
    return document.querySelector(sel);
  },
  rect(x) { const r = T.el(x).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; },
  async run(id) {
    const c = window.kagiz.commands().find((c) => c.id === id);
    if (!c) throw new Error('no command ' + id + '. Known: ' + window.kagiz.commands().map((c) => c.id).join(', '));
    // not awaited: a command that opens a dialog only finishes when the dialog closes
    void Promise.resolve(c.run()).catch((e) => console.error(e)); await T.sleep(300);
  },
  pdf() { const s = T.s(); return window.kagiz.buildPdf(s.pages, s.annots); },
  lib: () => import('/node_modules/.vite/deps/@cantoo_pdf-lib.js'),
};`;

const child = spawn(electron, ['.', `--remote-debugging-port=${port}`], {
  cwd: root,
  // KAGIZ_TABS=1 runs the steps inside a document tab of the tabbed shell (what the installed app uses)
  env: { ...process.env, ...(process.env.KAGIZ_TABS ? { KAGIZ_TEST_TABS: '1' } : { KAGIZ_TEST: '1' }), KAGIZ_DEV_URL: 'http://localhost:5273/?demo', KAGIZ_USERDATA: profile },
  stdio: 'ignore',
});

let ws;
let seq = 0;
const waiting = new Map();
const errors = [];
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq;
    waiting.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page' && !t.url.includes('tabs.html'));
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => {
          ws.onopen = res;
          ws.onerror = rej;
        });
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && waiting.has(msg.id)) {
            const w = waiting.get(msg.id);
            waiting.delete(msg.id);
            msg.error ? w.rej(new Error(msg.error.message)) : w.res(msg.result);
          } else if (msg.method === 'Runtime.exceptionThrown') {
            errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
          } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
            errors.push(msg.params.args.map((a) => a.description ?? a.value).join(' '));
          }
        };
        return;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('the app window did not appear');
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });

let failed = false;
try {
  await connect();
// KAGIZ_TEST_SIZE=1000x680 runs the steps in a smaller window
  if (process.env.KAGIZ_TEST_SIZE) {
    const [width, height] = process.env.KAGIZ_TEST_SIZE.split('x').map(Number);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
  }
  await send('Runtime.enable');
  await send('Page.enable');
  await evaluate(`for (let i = 0; i < 100 && !(window.kagiz && window.kagiz.store.getState().pages.length); i++) await new Promise((r) => setTimeout(r, 100)); ${HELPERS}; await T.sleep(600);`);

  for (const [i, step] of steps.entries()) {
    if ('eval' in step) {
      const body = /\breturn\b/.test(step.eval) ? step.eval : `return (${step.eval.replace(/;\s*$/, '')})`;
      console.log(`[${i}] eval =>`, JSON.stringify(await evaluate(body), null, 1));
    } else if ('click' in step) {
      const [x, y] = step.click;
      await mouse('mouseMoved', x, y, { buttons: 0 });
      await mouse('mousePressed', x, y);
      await mouse('mouseReleased', x, y);
      await new Promise((r) => setTimeout(r, 200));
    } else if ('drag' in step) {
      const [x1, y1, x2, y2] = step.drag;
      await mouse('mouseMoved', x1, y1, { buttons: 0 });
      await mouse('mousePressed', x1, y1);
      for (let k = 1; k <= 12; k++) {
        await mouse('mouseMoved', x1 + ((x2 - x1) * k) / 12, y1 + ((y2 - y1) * k) / 12);
        await new Promise((r) => setTimeout(r, 15));
      }
      await mouse('mouseReleased', x2, y2);
      await new Promise((r) => setTimeout(r, 250));
    } else if ('key' in step) {
      const modifiers = (step.alt ? 1 : 0) | (step.ctrl ? 2 : 0) | (step.shift ? 8 : 0);
      const key = step.key;
      const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
      const vk = key.length === 1 ? key.toUpperCase().charCodeAt(0) : { Escape: 27, Enter: 13, Delete: 46, Backspace: 8, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key] ?? 0;
      // Enter needs its text to count as a key press (form submit, button activation).
      const text = key === 'Enter' ? '\r' : undefined;
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, text });
      if (key.length === 1 && !step.ctrl && !step.alt) await send('Input.dispatchKeyEvent', { type: 'char', text: key, modifiers });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
      await new Promise((r) => setTimeout(r, 150));
    } else if ('type' in step) {
      await send('Input.insertText', { text: step.type });
      await new Promise((r) => setTimeout(r, 100));
    } else if ('wait' in step) {
      await new Promise((r) => setTimeout(r, step.wait));
    } else if ('shot' in step) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const file = join(outDir, step.shot);
      writeFileSync(file, Buffer.from(data, 'base64'));
      console.log(`[${i}] shot => ${file}`);
    }
  }
} catch (e) {
  failed = true;
  console.log('STEP FAILED:', e.message);
} finally {
  if (errors.length) console.log('PAGE ERRORS:\n - ' + [...new Set(errors)].slice(0, 12).join('\n - '));
  else console.log('no page errors');
  try {
    ws?.close();
  } catch {}
  child.kill();
  setTimeout(() => {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
    process.exit(failed ? 1 : 0);
  }, 400);
}
