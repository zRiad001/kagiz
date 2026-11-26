// Desktop shell. Documents open as tabs: every window is a BaseWindow with a thin tab
// strip (electron/tabs/) on top and one WebContentsView per document below it. Each tab
// runs the whole app exactly as a classic one-document window would, so nothing inside
// the app needs to know about tabs; switching tabs only shows and hides views.
//
// Files arrive from the command line, from "Open with" in Explorer, from a second launch,
// from Open recent and from the Open dialog; they open in a new tab of the window in front
// (an empty tab is reused, a file that is already open is focused instead).
//
// Test runs: KAGIZ_TEST keeps the classic single-view window with no tab strip (other
// test scripts attach to the first page target). KAGIZ_TEST_TABS runs the tabbed shell
// off-screen, with a few test-only hooks exposed to the tab strip page.
// Only what start-up needs is taken from electron here; dialogs, shell, screen and images
// are reached through `electron.` when they are first used.
const electron = require('electron');
const { app, BaseWindow, Menu, WebContentsView, ipcMain, nativeTheme, net, protocol } = electron;
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const DIST = (process.env.KAGIZ_TEST || process.env.KAGIZ_TEST_TABS) && process.env.KAGIZ_DIST ? path.resolve(process.env.KAGIZ_DIST) : path.join(__dirname, '..', 'dist');
const DEV_URL = process.env.KAGIZ_DEV_URL || '';
const TEST_TABS = !!process.env.KAGIZ_TEST_TABS;
// Automated test runs: own profile (so they never talk to a running copy) and an off-screen window.
const TEST = !!process.env.KAGIZ_TEST && !TEST_TABS;
const ANY_TEST = TEST || TEST_TABS;
const TABBED = !TEST;
if (process.env.KAGIZ_USERDATA) app.setPath('userData', process.env.KAGIZ_USERDATA);

/* ---------- process footprint ---------- */
// The app is offline and draws PDFs with canvas 2D: Chromium services it never uses are
// switched off before anything starts. Test runs may override these through
// KAGIZ_SHELL_OPTS (JSON) to measure each choice: { baseline: true } restores the plain
// Chromium defaults; { switches: ['name=value'], disableFeatures: [...], hwAccel: false,
// webPrefs: {...} } add to them.
const SHELL_OPTS = (() => {
  if (!ANY_TEST || !process.env.KAGIZ_SHELL_OPTS) return {};
  try {
    return JSON.parse(process.env.KAGIZ_SHELL_OPTS) || {};
  } catch {
    return {};
  }
})();
const LEAN = !SHELL_OPTS.baseline;
{
  const disabled = LEAN
    ? [
        'Translate',
        'MediaRouter',
        'OptimizationHints',
        'AutofillServerCommunication',
        'SpareRendererForSitePerProcess',
        'BackForwardCache',
        'HardwareMediaKeyHandling',
        'GlobalMediaControls',
        'InterestFeedContentSuggestions',
        'CertificateTransparencyComponentUpdater',
      ]
    : [];
  disabled.push(...(SHELL_OPTS.disableFeatures || []));
  if (disabled.length) app.commandLine.appendSwitch('disable-features', disabled.join(','));
  if (LEAN) {
    // Nothing here may ever reach the network on its own.
    for (const s of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'no-pings', 'disable-sync', 'metrics-recording-only']) {
      app.commandLine.appendSwitch(s);
    }
  }
  for (const s of SHELL_OPTS.switches || []) {
    const i = s.indexOf('=');
    if (i < 0) app.commandLine.appendSwitch(s);
    else app.commandLine.appendSwitch(s.slice(0, i), s.slice(i + 1));
  }
  if (SHELL_OPTS.hwAccel === false) app.disableHardwareAcceleration();
}
/** webPreferences shared by every page: no spellchecker (it would download dictionaries), no WebSQL, no WebGL (pdf.js draws with canvas 2D). */
const leanPrefs = () => (LEAN ? { spellcheck: false, enableWebSQL: false, webgl: false, ...(SHELL_OPTS.webPrefs || {}) } : { ...(SHELL_OPTS.webPrefs || {}) });

/* ---------- appearance (System / Light / Dark), kept in the main process ---------- */
// nativeTheme.themeSource drives every prefers-color-scheme rule in every window and tab.
// The choice lives in <userData>/preferences.json and is applied before the first window exists.
const prefsFile = () => path.join(app.getPath('userData'), 'preferences.json');
const APPEARANCES = ['system', 'light', 'dark'];
function readAppearance() {
  try {
    const v = JSON.parse(fsSync.readFileSync(prefsFile(), 'utf8')).appearance;
    return APPEARANCES.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}
function writePref(key, value) {
  let all = {};
  try {
    all = JSON.parse(fsSync.readFileSync(prefsFile(), 'utf8')) || {};
  } catch {}
  all[key] = value;
  try {
    fsSync.mkdirSync(path.dirname(prefsFile()), { recursive: true });
    fsSync.writeFileSync(prefsFile(), JSON.stringify(all));
  } catch {}
}
const writeAppearance = (value) => writePref('appearance', value);
nativeTheme.themeSource = readAppearance();

/* ---------- graphics: smooth scrolling (default) or memory saver ---------- */
// "Memory saver" draws with the processor instead of the graphics card and keeps that work
// inside the main process (one process fewer). Measured with one document open: about
// 180 MB less (280 MB against 458 MB). Its price is why it is not the default: on a
// 2560x1600 240 Hz screen scrolling drops from a steady 236 frames a second to 83-111 with
// uneven pacing, the view trails the wheel, and CPU use while scrolling triples. 0.9.6
// shipped it as the default and it felt laggy at once. The choice is made in Preferences
// and can only be applied when the app starts.
const GRAPHICS = ['saver', 'smooth'];
function readGraphics() {
  try {
    const v = JSON.parse(fsSync.readFileSync(prefsFile(), 'utf8')).graphics;
    return GRAPHICS.includes(v) ? v : 'smooth';
  } catch {
    return 'smooth';
  }
}
// what this run uses (test runs may force one with KAGIZ_SHELL_OPTS {"graphics":"smooth"})
const graphicsNow = GRAPHICS.includes(SHELL_OPTS.graphics) ? SHELL_OPTS.graphics : readGraphics();
if (graphicsNow === 'saver') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('in-process-gpu');
}

// The app is served from app://kagiz/ instead of file:// so that fetch(), module
// workers and wasm (all used by pdf.js) behave exactly as they do on a web server.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

const APP_URL = () => DEV_URL || 'app://kagiz/index.html';
const allowedNav = (url) => url.startsWith('app://kagiz/') || (DEV_URL && url.startsWith(new URL(DEV_URL).origin));

const pdfArgs = (argv, cwd) =>
  argv
    .slice(1)
    .filter((a) => !a.startsWith('-') && /\.pdf$/i.test(a))
    .map((a) => path.resolve(cwd || process.cwd(), a));

async function readDoc(file) {
  const bytes = await fs.readFile(file);
  return { path: file, name: path.basename(file), bytes };
}

const filtersOf = (kind) => [{ name: kind.description, extensions: kind.extensions }];

/** Writes next to the target first, then swaps: a failed write never leaves a half-saved file. */
async function writeSafely(target, bytes) {
  const tmp = `${target}.kagiz-tmp`;
  await fs.writeFile(tmp, bytes);
  await fs.rename(tmp, target);
}

const samePath = (a, b) => {
  if (!a || !b) return false;
  const x = path.resolve(a);
  const y = path.resolve(b);
  return process.platform === 'win32' || process.platform === 'darwin' ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/* ---------- window size and position, remembered between runs ---------- */

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  if (ANY_TEST) return null;
  try {
    const s = JSON.parse(fsSync.readFileSync(stateFile(), 'utf8'));
    const ok = [s.x, s.y, s.width, s.height].every((n) => Number.isFinite(n));
    if (!ok || s.width < 400 || s.height < 300) return null;
    // Ignore a position that is no longer on any screen (monitor unplugged).
    const visible = electron.screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return s.x + 80 < a.x + a.width && s.x + s.width - 80 > a.x && s.y >= a.y - 20 && s.y + 60 < a.y + a.height;
    });
    return { x: visible ? s.x : undefined, y: visible ? s.y : undefined, width: s.width, height: s.height, maximized: !!s.maximized };
  } catch {
    return null;
  }
}

function saveWindowState(win) {
  if (ANY_TEST || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
  const b = win.getNormalBounds();
  try {
    fsSync.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch {}
}

/* ---------- crash recovery copies ---------- */

/** webContents id -> recovery owner ids it has written (removed again when its tab or window closes on purpose) */
const recoveryOwners = new Map();
const recoveryDir = () => path.join(app.getPath('userData'), 'recovery');
const validOwner = (o) => typeof o === 'string' && /^[A-Za-z0-9]{6,40}$/.test(o);
const forgetRecovery = (owner) => {
  fsSync.rmSync(path.join(recoveryDir(), `${owner}.pdf`), { force: true });
  fsSync.rmSync(path.join(recoveryDir(), `${owner}.json`), { force: true });
};
const forgetRecoveryOf = (wcId) => {
  for (const owner of recoveryOwners.get(wcId) ?? []) forgetRecovery(owner);
  recoveryOwners.delete(wcId);
};

let windowsOpened = 0;

/* ---------- unsaved-changes question ---------- */

/** Test runs answer questions from this queue (index of the button) and record what was asked. */
const testAnswers = [];
const testQuestions = [];

function discardQuestion(name, note) {
  return {
    type: 'question',
    buttons: ['Close without saving', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: 'Kagiz',
    message: name ? `${name} has unsaved changes.` : 'This document has unsaved changes.',
    detail: `If you close it now, those changes are lost.${note ? `\n\n${note}` : ''}`,
  };
}

function testAnswer(opts) {
  testQuestions.push({ message: opts.message, detail: opts.detail, at: Date.now() });
  return testAnswers.length ? testAnswers.shift() : opts.cancelId;
}

/** Blocking form, needed inside 'will-prevent-unload'. True = discard the changes. */
function askDiscardSync(parent, name, note) {
  const opts = discardQuestion(name, note);
  if (TEST_TABS) return testAnswer(opts) === 0;
  return electron.dialog.showMessageBoxSync(parent, opts) === 0;
}

/** Non-blocking form: the window keeps painting (the tab in question is shown behind the box). */
async function askDiscard(parent, name, note) {
  const opts = discardQuestion(name, note);
  if (TEST_TABS) return testAnswer(opts) === 0;
  return (await electron.dialog.showMessageBox(parent, opts)).response === 0;
}

/* ================================================================
   Classic shell: one window per document (KAGIZ_TEST only)
   ================================================================ */

/** webContents id -> file to open once the page has loaded */
const pending = new Map();
/** webContents ids of windows that currently show no document */
const empty = new Set();

function createWindow(file) {
  const saved = windowsOpened === 0 ? loadWindowState() : null;
  // Further windows open a little down and to the right of the one in front.
  const anchor = electron.BrowserWindow.getFocusedWindow() || electron.BrowserWindow.getAllWindows()[0];
  const cascade = !saved && anchor && !anchor.isMaximized() ? { x: anchor.getBounds().x + 32, y: anchor.getBounds().y + 32 } : {};
  windowsOpened++;
  const win = new electron.BrowserWindow({
    width: saved ? saved.width : 1320,
    height: saved ? saved.height : 880,
    ...(saved && saved.x !== undefined ? { x: saved.x, y: saved.y } : cascade),
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: '#d9dedc',
    title: 'Kagiz',
    ...(TEST ? { x: -6000, y: 0, skipTaskbar: true } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      ...leanPrefs(),
      backgroundThrottling: !TEST,
    },
  });
  const id = win.webContents.id;
  pending.set(id, file || null);
  empty.add(id);

  win.once('ready-to-show', () => {
    if (TEST) win.showInactive();
    else win.show();
    if (saved && saved.maximized) win.maximize();
  });
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => {
    pending.delete(id);
    empty.delete(id);
    // A window closed on purpose leaves no recovery copy behind; a crash does.
    forgetRecoveryOf(id);
  });

  // The page blocks unload while there are unsaved changes; ask before discarding them.
  win.webContents.on('will-prevent-unload', (event) => {
    if (TEST) {
      event.preventDefault();
      return;
    }
    if (askDiscardSync(win, '')) event.preventDefault();
  });

  // Links inside documents open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) void electron.shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!allowedNav(url)) event.preventDefault();
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });

  void win.loadURL(APP_URL());
  return win;
}

async function openFileClassic(file) {
  // Reuse a window that has nothing open; otherwise give the file its own window.
  const free = electron.BrowserWindow.getAllWindows().find((w) => empty.has(w.webContents.id) && !pending.get(w.webContents.id));
  if (!free) {
    createWindow(file);
    return;
  }
  try {
    free.webContents.send('kagiz:open-doc', await readDoc(file));
    if (free.isMinimized()) free.restore();
    free.focus();
  } catch (e) {
    electron.dialog.showErrorBox('Kagiz', `Could not open ${file}\n${e.message}`);
  }
}

/* ================================================================
   Tabbed shell
   ================================================================ */

const STRIP_H = 36;
/** How long a tab counts as busy after a document was handed to it (until it reports the document). */
const EXPECT_MS = 20_000;

/** @typedef {{ win: any, strip: any, tabs: Tab[], active: Tab | null, fullscreen: boolean, fsByPage: boolean, forceClose: boolean, asking: boolean, lastFocus: number }} TabWindow */
/**
 * A tab keeps its id for its whole life; its page (view) can come and go: a sleeping tab
 * has no view at all and gets a fresh one when it is shown again.
 * @typedef {{ id: number, wcId: number, view: any, w: TabWindow, name: string | null, path: string | null, dirty: boolean, hasDoc: boolean, pendingDoc: any, expectUntil: number, ready: boolean, fullscreen: boolean,
 *   hiddenAt: number, asleep: boolean, waking: boolean, wakeError: string | null, snapshot: any, restore: any, sleepBlocked: string | null, printing: number, wakeTimer: any }} Tab
 */

/** @type {Set<TabWindow>} */
const wins = new Set();
/** tab id -> tab (the ids the strip knows) */
const tabsById = new Map();
/** webContents id of a tab's current page -> tab (who sent an IPC message) */
const wcTabs = new Map();
/** strip webContents id -> window */
const stripOwners = new Map();
/** files of recently closed tabs, for Ctrl+Shift+T */
const closedPaths = [];
let focusSeq = 0;

const dark = () => nativeTheme.shouldUseDarkColors;
// Same values as --mat and --panel-2 in src/styles.css and electron/tabs/tabs.css.
const docBg = () => (dark() ? '#202524' : '#d9dedc');
const stripBg = () => (dark() ? '#262b2a' : '#e6eae8');

const alive = (w) => !!w && wins.has(w) && !w.win.isDestroyed();
/** The tab is open (awake with a live page, or asleep). */
const tabAlive = (t) => !!t && tabsById.has(t.id) && (t.asleep || (!!t.view && !t.view.webContents.isDestroyed()));
/** The tab has a live page to talk to. */
const tabAwake = (t) => tabAlive(t) && !t.asleep;
const isExpecting = (t) => t.expectUntil > Date.now();
/** A tab that shows the start sheet and is not about to receive a document. */
const isEmptyTab = (t) => !t.hasDoc && !t.pendingDoc && !isExpecting(t);
const hasSomething = (t) => t.hasDoc || !!t.pendingDoc || isExpecting(t);

/** The window the user worked in last (the one in front). */
function frontWindow() {
  let best = null;
  for (const w of wins) if (alive(w) && (!best || w.lastFocus > best.lastFocus)) best = w;
  return best;
}

function windowOfSender(sender) {
  const tab = wcTabs.get(sender.id);
  if (tab) return tab.w.win;
  const w = stripOwners.get(sender.id);
  if (w) return w.win;
  try {
    return electron.BrowserWindow.fromWebContents(sender);
  } catch {
    return null;
  }
}

/** The active tab is asleep or waking up: the strip covers the document area with a quiet "Reopening…" panel. */
const curtainOf = (w) => {
  const t = w.active;
  return t && tabAlive(t) && (t.asleep || t.waking || t.wakeError) ? t : null;
};

function layout(w) {
  if (!alive(w)) return;
  const [width, height] = w.win.getContentSize();
  const top = w.fullscreen ? 0 : STRIP_H;
  const curtain = !w.fullscreen && curtainOf(w);
  // The curtain leaves the bottom pixel row uncovered: a page Chromium sees as fully covered
  // counts as hidden and would not lay out or paint while it reopens.
  w.strip.setBounds({ x: 0, y: 0, width, height: curtain ? Math.max(STRIP_H, height - 1) : STRIP_H });
  w.strip.setVisible(!w.fullscreen);
  // Hidden tabs get their bounds too, so switching never has to wait for a relayout.
  for (const t of w.tabs) if (t.view) t.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
}

function updateTitle(w) {
  if (!alive(w)) return;
  const t = w.active;
  const name = t && hasSomething(t) && t.name;
  w.win.setTitle(name ? `${name} - Kagiz` : 'Kagiz');
}

function pushStrip(w) {
  if (!alive(w) || w.strip.webContents.isDestroyed()) return;
  w.strip.webContents.send('tabs:state', {
    tabs: w.tabs.map((t) => ({
      id: t.id,
      name: hasSomething(t) ? t.name || 'Untitled' : null,
      path: hasSomething(t) ? t.path : null,
      dirty: t.dirty,
      hasDoc: hasSomething(t),
      asleep: t.asleep,
    })),
    active: w.active ? w.active.id : null,
    curtain: (() => {
      const t = !w.fullscreen && curtainOf(w);
      return t ? { id: t.id, name: t.name || 'Untitled', path: t.path, error: t.wakeError } : null;
    })(),
  });
}

function refresh(w) {
  pushStrip(w);
  updateTitle(w);
}

function focusWindow(w) {
  if (!alive(w) || ANY_TEST) return;
  if (w.win.isMinimized()) w.win.restore();
  w.win.focus();
}

function activate(tab, focus = true) {
  if (!tabAlive(tab)) return;
  const w = tab.w;
  const prev = w.active;
  w.active = tab;
  tab.hiddenAt = 0;
  tab.sleepBlocked = null;
  // A sleeping or waking tab: the strip's curtain covers the area first.
  if (curtainOf(w)) layout(w);
  // Show the new one before hiding the old one: no blank frame in between.
  if (tab.view) tab.view.setVisible(true);
  if (prev && prev !== tab && tabAlive(prev)) {
    if (prev.view) prev.view.setVisible(false);
    prev.hiddenAt = Date.now();
  }
  if (tab.asleep && !tab.wakeError) void wake(tab);
  if (focus && tab.view && !tab.waking) tab.view.webContents.focus();
  layout(w);
  refresh(w);
  scheduleSleep();
}

function createTabWindow(opts = {}) {
  const saved = windowsOpened === 0 && !opts.bounds ? loadWindowState() : null;
  const anchor = frontWindow();
  const cascade =
    !saved && anchor && !anchor.win.isMaximized() && !anchor.win.isFullScreen()
      ? { x: anchor.win.getBounds().x + 32, y: anchor.win.getBounds().y + 32 }
      : {};
  windowsOpened++;
  const b = opts.bounds;
  const win = new BaseWindow({
    width: b ? b.width : saved ? saved.width : 1320,
    height: b ? b.height : saved ? saved.height : 880,
    ...(b ? { x: b.x, y: b.y } : saved && saved.x !== undefined ? { x: saved.x, y: saved.y } : cascade),
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: stripBg(),
    title: 'Kagiz',
    ...(TEST_TABS ? { x: -6000 - windowsOpened * 40, y: 0, skipTaskbar: true } : {}),
  });
  const strip = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'tabs', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      ...leanPrefs(),
      // It has no timers; a minimised window's strip may be throttled like any hidden page.
      backgroundThrottling: !ANY_TEST || !!process.env.KAGIZ_PROD_LIKE,
      additionalArguments: TEST_TABS ? ['--kagiz-test-tabs'] : [],
    },
  });
  strip.setBackgroundColor(stripBg());
  /** @type {TabWindow} */
  const w = { win, strip, tabs: [], active: null, fullscreen: false, fsByPage: false, forceClose: false, asking: false, lastFocus: ++focusSeq };
  wins.add(w);
  stripOwners.set(strip.webContents.id, w);
  win.contentView.addChildView(strip);
  layout(w);

  for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, () => layout(w));
  // The window left full screen by itself while a page was in full screen: tell the page.
  win.on('leave-full-screen', () => {
    if (w.fullscreen && w.active && tabAwake(w.active)) {
      void w.active.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen().catch(() => {})', true).catch(() => {});
    }
  });
  win.on('focus', () => {
    w.lastFocus = ++focusSeq;
    if (w.active && tabAwake(w.active) && !w.active.waking) w.active.view.webContents.focus();
  });
  win.on('close', (e) => {
    if (w.forceClose) {
      saveWindowState(win);
      return;
    }
    e.preventDefault();
    void closeWindow(w);
  });
  win.on('closed', () => {
    wins.delete(w);
    stripOwners.delete(strip.webContents.id);
    for (const t of [...w.tabs]) {
      if (tabAwake(t)) t.view.webContents.close();
      else if (tabAlive(t)) removeTab(t);
    }
    if (!strip.webContents.isDestroyed()) strip.webContents.close();
    scheduleSleep();
  });

  const swc = strip.webContents;
  swc.on('before-input-event', (e, input) => onKey(w, e, input, null));
  swc.setWindowOpenHandler(() => ({ action: 'deny' }));
  swc.on('will-navigate', (e) => e.preventDefault());
  let shown = false;
  const show = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    if (TEST_TABS) win.showInactive();
    else win.show();
    if (saved && saved.maximized) win.maximize();
  };
  swc.once('did-finish-load', () => {
    pushStrip(w);
    show();
  });
  setTimeout(show, 1500);
  void swc.loadFile(path.join(__dirname, 'tabs', 'tabs.html'));
  return w;
}

/** A new tab in `w`; `doc` ({ path, name, bytes }) is opened in it as soon as its page asks. */
function createTab(w, doc, opts = {}) {
  /** @type {Tab} */
  const tab = {
    id: 0,
    wcId: 0,
    view: null,
    w,
    name: doc ? doc.name : null,
    path: doc && doc.path ? doc.path : null,
    dirty: false,
    hasDoc: false,
    pendingDoc: doc || null,
    expectUntil: 0,
    ready: false,
    fullscreen: false,
    hiddenAt: Date.now(),
    asleep: false,
    waking: false,
    wakeError: null,
    snapshot: null,
    restore: null,
    sleepBlocked: null,
    printing: 0,
    wakeTimer: null,
  };
  attachPage(tab);
  tab.id = tab.wcId;
  tabsById.set(tab.id, tab);
  const at = Number.isInteger(opts.index) ? Math.max(0, Math.min(opts.index, w.tabs.length)) : w.tabs.length;
  w.tabs.splice(at, 0, tab);
  layout(w);
  void tab.view.webContents.loadURL(APP_URL());
  if (opts.activate === false) {
    refresh(w);
    scheduleSleep();
  } else activate(tab);
  return tab;
}

/** Gives the tab a fresh page (a new tab, or a sleeping one waking up). The caller loads it. */
function attachPage(tab) {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      ...leanPrefs(),
      backgroundThrottling: !ANY_TEST || !!process.env.KAGIZ_PROD_LIKE,
      additionalArguments: ['--kagiz-tabbed'],
    },
  });
  view.setBackgroundColor(docBg());
  tab.view = view;
  tab.wcId = view.webContents.id;
  tab.ready = false;
  wcTabs.set(tab.wcId, tab);
  view.setVisible(false);
  tab.w.win.contentView.addChildView(view);
  wireTab(tab, view);
}

function wireTab(tab, view) {
  const wc = view.webContents;
  const wcId = wc.id;
  // The page blocks unload while it has unsaved changes. Closing a tab on purpose asks
  // beforehand (see closeTabs), so this only fires when the reported state was stale.
  wc.on('will-prevent-unload', (event) => {
    const w = tab.w;
    if (w.forceClose || tab.forceClose) {
      event.preventDefault();
      return;
    }
    if (askDiscardSync(w.win, tab.name)) event.preventDefault();
  });
  // Links inside documents open in the system browser, never inside the app.
  wc.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) void electron.shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    if (!allowedNav(url)) event.preventDefault();
  });
  wc.on('before-input-event', (e, input) => onKey(tab.w, e, input, tab));
  wc.on('enter-html-full-screen', () => setPageFullscreen(tab, true));
  wc.on('leave-html-full-screen', () => setPageFullscreen(tab, false));
  wc.once('destroyed', () => {
    wcTabs.delete(wcId);
    // A page put to sleep on purpose is destroyed too; the tab stays.
    if (tab.view === view) removeTab(tab);
  });
}

function removeTab(tab) {
  if (!tabsById.has(tab.id)) return;
  tabsById.delete(tab.id);
  clearTimeout(tab.wakeTimer);
  // A tab closed on purpose leaves no recovery copy behind.
  forgetRecoveryOf(tab.wcId);
  if (tab.path) {
    closedPaths.push(tab.path);
    if (closedPaths.length > 25) closedPaths.shift();
  }
  const w = tab.w;
  const i = w.tabs.indexOf(tab);
  if (i >= 0) w.tabs.splice(i, 1);
  scheduleSleep();
  if (!alive(w)) return;
  if (tab.view) {
    try {
      w.win.contentView.removeChildView(tab.view);
    } catch {}
  }
  if (tab.fullscreen) setPageFullscreen(tab, false);
  if (w.active === tab) {
    w.active = null;
    const next = w.tabs[Math.min(Math.max(i, 0), w.tabs.length - 1)];
    if (next) activate(next);
  }
  if (!w.tabs.length && !w.forceClose) {
    // Only happens when a page closed itself; a window never stays without tabs.
    w.forceClose = true;
    w.win.close();
    return;
  }
  refresh(w);
}

/** HTML full screen of a page (present mode, View > Full screen) covers the whole window. */
function setPageFullscreen(tab, on) {
  const w = tab.w;
  tab.fullscreen = on;
  if (!alive(w)) return;
  if (on) {
    w.fullscreen = true;
    if (!w.win.isFullScreen()) {
      w.fsByPage = true;
      w.win.setFullScreen(true);
    }
  } else {
    w.fullscreen = w.tabs.some((t) => t.fullscreen);
    if (!w.fullscreen && w.fsByPage) {
      w.fsByPage = false;
      if (w.win.isFullScreen()) w.win.setFullScreen(false);
    }
  }
  layout(w);
}

/* ---------- sleeping tabs ---------- */
// A background tab that has been hidden for a while and has nothing to lose gives its
// memory back: its page (a whole renderer process) is closed, and the tab stays in the
// strip with its name and path. Shown again, it reopens the file from disk and goes back
// to the same page, zoom, fit and side panel (the page hands over that snapshot before it
// sleeps). Never put to sleep: the tab in front, unsaved changes, undo history, a busy
// page, a mode, tool, search or dialog in use, no file on disk, printing, full screen.

/** A background tab hidden this long goes to sleep. */
const SLEEP_AFTER_MS = 3 * 60_000;
/** ...and this soon while the computer is short of memory. */
const SLEEP_AFTER_LOW_MEMORY_MS = 2 * 60_000;
/** "Short of memory": less than this much free (MB), or less than this share of all memory. */
const LOW_MEMORY_MB = 1024;
const LOW_MEMORY_SHARE = 0.1;
/** While some tab could go to sleep, free memory is looked at this often. No timer runs otherwise. */
const MEMORY_CHECK_MS = 2 * 60_000;
/** A waking tab is shown after this long even if its page never said it was ready. */
const WAKE_TIMEOUT_MS = 15_000;
/** Test runs: KAGIZ_SLEEP_MS replaces both delays. */
const SLEEP_TEST_MS = ANY_TEST && Number(process.env.KAGIZ_SLEEP_MS) > 0 ? Number(process.env.KAGIZ_SLEEP_MS) : 0;

function lowMemory() {
  try {
    const m = process.getSystemMemoryInfo(); // KB
    return m.free < LOW_MEMORY_MB * 1024 || m.free < m.total * LOW_MEMORY_SHARE;
  } catch {
    return false;
  }
}
const sleepDelay = (low) => SLEEP_TEST_MS || (low ? SLEEP_AFTER_LOW_MEMORY_MS : SLEEP_AFTER_MS);

/** Why the shell will not put this tab to sleep now ('' = it may ask the page). */
function sleepVeto(t) {
  if (!tabAwake(t)) return 'not awake';
  const w = t.w;
  if (!alive(w) || w.active === t || !t.hiddenAt) return 'shown';
  if (t.waking) return 'waking';
  if (!t.ready || !t.hasDoc || t.pendingDoc || isExpecting(t)) return 'no document';
  if (!t.path) return 'no file on disk';
  if (t.dirty) return 'unsaved changes';
  if (t.printing) return 'printing';
  if (t.fullscreen || w.asking || t.forceClose) return 'busy';
  return '';
}

let sleepTimer = null;
/** One timer for the earliest tab that could go to sleep; none while there is no such tab. */
function scheduleSleep() {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  let first = Infinity;
  for (const t of tabsById.values()) if (!t.sleepBlocked && !sleepVeto(t)) first = Math.min(first, t.hiddenAt);
  if (first === Infinity) return;
  const low = lowMemory();
  let wait = first + sleepDelay(low) - Date.now();
  if (!low && !SLEEP_TEST_MS) wait = Math.min(wait, MEMORY_CHECK_MS);
  sleepTimer = setTimeout(sleepDue, Math.max(SLEEP_TEST_MS ? 50 : 1000, wait));
}

async function sleepDue() {
  sleepTimer = null;
  const delay = sleepDelay(lowMemory());
  const now = Date.now();
  for (const t of [...tabsById.values()]) {
    if (!t.sleepBlocked && !sleepVeto(t) && now - t.hiddenAt >= delay) await trySleep(t);
  }
  scheduleSleep();
}

const snapWaits = new Map();
let snapSeq = 0;
/** The page's own answer: { ok, reason, current, zoom, fit, sidebar }, or null when it does not answer. */
function askSnapshot(t) {
  return new Promise((resolve) => {
    const seq = ++snapSeq;
    const done = (v) => {
      clearTimeout(timer);
      snapWaits.delete(seq);
      resolve(v);
    };
    const timer = setTimeout(() => done(null), 3000);
    snapWaits.set(seq, { wcId: t.wcId, done });
    t.view.webContents.send('kagiz:tabs-snapshot-req', seq);
  });
}
function cleanSnapshot(s) {
  if (!s || typeof s !== 'object') return null;
  const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : v === null ? null : undefined);
  return {
    ok: s.ok === true,
    reason: typeof s.reason === 'string' ? s.reason.slice(0, 80) : '',
    current: Math.round(num(s.current, 0, 1e6) ?? 0),
    zoom: num(s.zoom, 0.05, 16),
    fit: str(s.fit, 16),
    sidebar: str(s.sidebar, 64),
  };
}

/** Puts the tab to sleep when the shell and the page both agree. Resolves '' or why not. */
async function trySleep(t) {
  let why = sleepVeto(t);
  if (why) return why;
  const snap = await askSnapshot(t);
  why = sleepVeto(t) || (!snap ? 'page did not answer' : snap.ok ? '' : snap.reason || 'busy');
  if (why) {
    // Nothing a hidden tab shows changes by itself: wait until it is shown or reports again.
    t.sleepBlocked = why;
    return why;
  }
  putToSleep(t, snap);
  return '';
}

function putToSleep(t, snap) {
  const view = t.view;
  const w = t.w;
  t.snapshot = snap;
  t.asleep = true;
  t.view = null;
  t.ready = false;
  wcTabs.delete(t.wcId);
  forgetRecoveryOf(t.wcId);
  try {
    w.win.contentView.removeChildView(view);
  } catch {}
  // Nothing unsaved (checked twice above): no unload question.
  view.webContents.close();
  refresh(w);
}

/** Reopens a sleeping tab's file in a fresh page; the strip shows "Reopening…" meanwhile. */
async function wake(t) {
  if (!t.asleep || t.waking) return;
  t.waking = true;
  t.wakeError = null;
  layout(t.w);
  refresh(t.w);
  let doc;
  try {
    doc = await readDoc(t.path);
  } catch (e) {
    t.waking = false;
    t.wakeError =
      e && e.code === 'ENOENT'
        ? `The file is no longer at ${t.path}. It may have been moved, renamed or deleted.`
        : `The file could not be read. ${String((e && e.message) || e)}`;
    if (alive(t.w)) {
      layout(t.w);
      refresh(t.w);
    }
    return;
  }
  if (!tabsById.has(t.id) || !t.asleep || !alive(t.w)) {
    t.waking = false;
    return;
  }
  const w = t.w;
  t.asleep = false;
  t.restore = t.snapshot;
  t.snapshot = null;
  t.hasDoc = false;
  t.pendingDoc = doc;
  attachPage(t);
  // It lays out and paints under the strip's curtain, and comes out once it is back where it was.
  w.win.contentView.addChildView(w.strip);
  layout(w);
  t.view.setVisible(w.active === t);
  void t.view.webContents.loadURL(APP_URL());
  t.wakeTimer = setTimeout(() => wakeDone(t), WAKE_TIMEOUT_MS);
}

function wakeDone(t) {
  clearTimeout(t.wakeTimer);
  t.wakeTimer = null;
  t.restore = null;
  if (!t.waking) return;
  t.waking = false;
  if (!tabAwake(t) || !alive(t.w)) return;
  const w = t.w;
  if (w.active === t) {
    t.view.setVisible(true);
    t.view.webContents.focus();
  }
  layout(w);
  refresh(w);
}

/* ---------- closing tabs and windows ---------- */

/**
 * Closes these tabs of one window. Unsaved changes are asked about first, one question per
 * dirty tab (that tab is shown behind it); Cancel keeps every tab of the request open.
 * Returns false when cancelled.
 */
async function closeTabs(w, list, note) {
  if (!alive(w) || w.asking) return false;
  list = list.filter(tabAlive);
  if (!list.length) return true;
  const dirty = list.filter((t) => t.dirty);
  w.asking = true;
  try {
    for (const [i, t] of dirty.entries()) {
      if (!tabAlive(t)) continue;
      activate(t);
      const n = note ?? (dirty.length > 1 ? `Document ${i + 1} of ${dirty.length} with unsaved changes.` : '');
      if (!(await askDiscard(w.win, t.name, n))) return false;
    }
  } finally {
    w.asking = false;
  }
  for (const t of list) {
    if (!tabAlive(t)) continue;
    if (!tabAwake(t)) {
      // A sleeping tab has no page and nothing unsaved.
      removeTab(t);
      continue;
    }
    if (t.dirty) {
      // Already confirmed above: let the page go without asking again.
      t.forceClose = true;
      t.view.webContents.close();
    } else {
      // Waits for the page's own unload check, in case it has changes it did not report yet.
      t.view.webContents.close({ waitForBeforeUnload: true });
    }
  }
  return true;
}

/** Ctrl+W, the tab's close button, middle click. The last tab stays as the start sheet. */
async function requestCloseTab(tab) {
  if (!tabAlive(tab)) return;
  const w = tab.w;
  if (w.tabs.length > 1) {
    await closeTabs(w, [tab]);
    return;
  }
  if (!hasSomething(tab) || w.asking) return;
  if (tab.dirty) {
    w.asking = true;
    let ok = false;
    try {
      ok = await askDiscard(w.win, tab.name, '');
    } finally {
      w.asking = false;
    }
    if (!ok) return;
  }
  if (!tabAwake(tab)) {
    // The last tab could not be reopened: it becomes an empty start tab.
    tab.asleep = false;
    tab.waking = false;
    tab.wakeError = null;
    tab.snapshot = null;
    tab.name = tab.path = null;
    tab.hasDoc = false;
    attachPage(tab);
    layout(w);
    tab.view.setVisible(w.active === tab);
    void tab.view.webContents.loadURL(APP_URL());
    refresh(w);
    return;
  }
  // The page closes its document (it does not ask again: the question was just answered).
  tab.view.webContents.send('kagiz:tabs-close-doc');
}

/** Asks about every dirty tab of the window, then closes it. Resolves false when cancelled. */
async function confirmWindow(w) {
  if (!alive(w) || w.asking) return false;
  const dirty = w.tabs.filter((t) => tabAlive(t) && t.dirty);
  w.asking = true;
  try {
    for (const [i, t] of dirty.entries()) {
      if (!tabAlive(t)) continue;
      activate(t);
      focusWindow(w);
      const note = dirty.length > 1 ? `Document ${i + 1} of ${dirty.length} in this window with unsaved changes. Cancel keeps the window open.` : '';
      if (!(await askDiscard(w.win, t.name, note))) return false;
    }
  } finally {
    w.asking = false;
  }
  return true;
}

function destroyWindow(w) {
  if (!alive(w)) return;
  saveWindowState(w.win);
  w.forceClose = true;
  for (const t of [...w.tabs]) if (tabAwake(t)) t.view.webContents.close();
  w.win.close();
}

async function closeWindow(w) {
  if (await confirmWindow(w)) destroyWindow(w);
}

let exiting = false;
/** Exit: every window, every dirty tab, one question each; Cancel stops the whole exit. */
async function exitAll() {
  if (exiting) return;
  exiting = true;
  try {
    for (const w of [...wins]) if (!(await confirmWindow(w))) return;
    for (const w of [...wins]) destroyWindow(w);
  } finally {
    exiting = false;
  }
}

/* ---------- moving tabs ---------- */

function moveTab(w, id, index) {
  const t = tabsById.get(id);
  if (!t || t.w !== w) return;
  const from = w.tabs.indexOf(t);
  const to = Math.max(0, Math.min(index, w.tabs.length - 1));
  if (from < 0 || from === to) return refresh(w);
  w.tabs.splice(from, 1);
  w.tabs.splice(to, 0, t);
  refresh(w);
}

function detachTab(tab) {
  if (!tabAlive(tab) || tab.waking) return null;
  const from = tab.w;
  if (from.tabs.length < 2 || from.asking) return null;
  const b = from.win.isMaximized() || from.win.isFullScreen() ? from.win.getNormalBounds() : from.win.getBounds();
  const to = createTabWindow({ bounds: { x: b.x + 32, y: b.y + 32, width: b.width, height: b.height } });
  const i = from.tabs.indexOf(tab);
  from.tabs.splice(i, 1);
  if (tab.view) {
    try {
      from.win.contentView.removeChildView(tab.view);
    } catch {}
  }
  if (from.active === tab) {
    from.active = null;
    activate(from.tabs[Math.min(i, from.tabs.length - 1)], false);
  }
  refresh(from);
  layout(from);
  tab.w = to;
  to.tabs.push(tab);
  if (tab.view) to.win.contentView.addChildView(tab.view);
  layout(to);
  activate(tab);
  return to;
}

/* ---------- opening files ---------- */

function findTabByPath(file) {
  for (const t of tabsById.values()) {
    if (samePath(t.path, file) || (t.pendingDoc && samePath(t.pendingDoc.path, file))) return t;
  }
  return null;
}

/** Hands a document to an existing tab (the page may not have loaded yet). */
function giveDoc(tab, doc) {
  tab.name = doc.name;
  tab.path = doc.path || null;
  if (tab.ready) {
    tab.view.webContents.send('kagiz:open-doc', doc);
    tab.expectUntil = Date.now() + EXPECT_MS;
  } else {
    tab.pendingDoc = doc;
  }
}

/**
 * Opens a file in a tab: focuses it when it is already open, else uses the empty tab in
 * front, else a new tab of `w` (or of the window in front). Resolves
 * { ok: true, focused?, tabId } or { ok: false, reason: 'missing' | 'error', message }.
 */
async function openFileInTab(file, opts = {}) {
  const already = findTabByPath(file);
  if (already) {
    activate(already);
    focusWindow(already.w);
    return { ok: true, focused: true, tabId: already.id };
  }
  let doc;
  try {
    doc = await readDoc(file);
  } catch (e) {
    return { ok: false, reason: e && e.code === 'ENOENT' ? 'missing' : 'error', message: String((e && e.message) || e) };
  }
  const again = findTabByPath(file);
  if (again) {
    activate(again);
    focusWindow(again.w);
    return { ok: true, focused: true, tabId: again.id };
  }
  let w = alive(opts.w) ? opts.w : frontWindow();
  if (!w) w = createTabWindow();
  const target = w.active && isEmptyTab(w.active) ? w.active : w.tabs.find(isEmptyTab);
  let tab;
  if (target) {
    giveDoc(target, doc);
    activate(target);
    tab = target;
  } else {
    tab = createTab(w, doc);
  }
  focusWindow(w);
  return { ok: true, tabId: tab.id };
}

// Opens one after the other, so two files arriving together never race for the same empty tab.
let openQueue = Promise.resolve();
function queueOpen(file, opts) {
  const run = openQueue.then(() => openFileInTab(file, opts));
  openQueue = run.catch(() => {});
  return run;
}

/** Command line, Explorer, second launch: failures are shown as an error box. */
function openFromOutside(file, opts) {
  void queueOpen(file, opts).then((r) => {
    if (!r.ok) electron.dialog.showErrorBox('Kagiz', `Could not open ${file}\n${r.message}`);
  });
}

function newWindowWithTab() {
  const w = createTabWindow();
  createTab(w, null);
  return w;
}

/* ---------- keyboard ---------- */

/** Window-level keys: tab switching, new tab, close tab, DevTools. The page never sees these. */
function onKey(w, event, input, tab) {
  if (input.type !== 'keyDown' || !alive(w)) return;
  const key = input.key;
  const ctrl = input.control || input.meta;
  if (key === 'F12' && !ctrl && !input.alt) {
    event.preventDefault();
    // Shift+F12 in the tab strip opens the strip's own tools; F12 always the document's.
    if (!tab && input.shift) w.strip.webContents.toggleDevTools();
    else (tab || w.active)?.view?.webContents.toggleDevTools();
    return;
  }
  // Alt+1..8 jump to that tab, Alt+9 to the last one. Ctrl+0 / Ctrl+1 / Ctrl+2 stay the
  // zoom keys they are in Acrobat, whatever the number of tabs.
  if (input.alt && !ctrl && !input.shift && /^Digit[1-9]$/.test(input.code || '') && !w.fullscreen) {
    const count = w.tabs.length;
    if (count > 1) {
      event.preventDefault();
      const d = Number(input.code.slice(5));
      activate(w.tabs[d === 9 ? count - 1 : Math.min(d, count) - 1]);
    }
    return;
  }
  if (!ctrl || input.alt) return;
  // While a page is in full screen the keys belong to it.
  if (w.fullscreen) return;
  const k = key.length === 1 ? key.toLowerCase() : key;
  const n = w.tabs.length;
  const at = w.active ? w.tabs.indexOf(w.active) : -1;
  if (k === 'Tab' || k === 'PageDown' || k === 'PageUp') {
    event.preventDefault();
    if (n < 2) return;
    const back = k === 'PageUp' || (k === 'Tab' && input.shift);
    activate(w.tabs[(at + (back ? -1 : 1) + n) % n]);
  } else if (k === 't' && !input.shift) {
    event.preventDefault();
    createTab(w, null);
  } else if (k === 't' && input.shift) {
    event.preventDefault();
    while (closedPaths.length) {
      const p = closedPaths.pop();
      if (fsSync.existsSync(p)) {
        openFromOutside(p, { w });
        break;
      }
    }
  } else if ((k === 'w' && !input.shift) || k === 'F4') {
    event.preventDefault();
    if (w.active) void requestCloseTab(w.active);
  }
}

/* ---------- tab strip menus ---------- */

function tabMenu(w, tab, pos) {
  const i = w.tabs.indexOf(tab);
  const menu = Menu.buildFromTemplate([
    { label: 'Close', accelerator: 'Ctrl+W', registerAccelerator: false, click: () => void requestCloseTab(tab) },
    { label: 'Close others', enabled: w.tabs.length > 1, click: () => void closeTabs(w, w.tabs.filter((t) => t !== tab)).then((ok) => ok && activate(tab)) },
    { label: 'Close to the right', enabled: i < w.tabs.length - 1, click: () => void closeTabs(w, w.tabs.slice(i + 1)).then((ok) => ok && activate(tab)) },
    { type: 'separator' },
    { label: 'Move to new window', enabled: w.tabs.length > 1, click: () => detachTab(tab) },
    { label: 'Show in folder', enabled: !!tab.path, click: () => tab.path && electron.shell.showItemInFolder(tab.path) },
  ]);
  menu.popup({ window: w.win, x: Math.round(pos.x), y: Math.round(pos.y) });
}

function overflowMenu(w, pos) {
  const menu = Menu.buildFromTemplate(
    w.tabs.map((t) => ({
      label: `${hasSomething(t) ? t.name || 'Untitled' : 'New tab'}${t.dirty ? '  •' : ''}`,
      type: 'radio',
      checked: t === w.active,
      click: () => activate(t),
    })),
  );
  menu.popup({ window: w.win, x: Math.round(pos.x), y: Math.round(pos.y) });
}

/* ================================================================
   Start-up and IPC
   ================================================================ */

function focusSomeWindow() {
  if (TABBED) {
    const w = frontWindow();
    if (w) focusWindow(w);
    else newWindowWithTab();
    return;
  }
  const win = electron.BrowserWindow.getAllWindows()[0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  } else {
    createWindow();
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    const files = pdfArgs(argv, cwd);
    if (files.length) {
      if (TABBED) files.forEach((f) => openFromOutside(f));
      else files.forEach((f) => void openFileClassic(f));
      return;
    }
    if (argv.includes('--new-window')) {
      if (TABBED) newWindowWithTab();
      else createWindow();
      return;
    }
    focusSomeWindow();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);

    protocol.handle('app', (request) => {
      const url = new URL(request.url);
      const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const file = path.normalize(path.join(DIST, rel));
      if (!file.startsWith(DIST)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });

    nativeTheme.on('updated', () => {
      for (const w of wins) {
        if (!alive(w)) continue;
        w.win.setBackgroundColor(stripBg());
        w.strip.setBackgroundColor(stripBg());
        for (const t of w.tabs) if (t.view) t.view.setBackgroundColor(docBg());
      }
    });

    ipcMain.handle('kagiz:initial', async (event) => {
      const tab = wcTabs.get(event.sender.id);
      if (tab) {
        // The page registers its "open this" listener in the same tick as it asks this.
        tab.ready = true;
        const doc = tab.pendingDoc;
        tab.pendingDoc = null;
        if (doc) tab.expectUntil = Date.now() + EXPECT_MS;
        return doc;
      }
      const file = pending.get(event.sender.id);
      pending.set(event.sender.id, null);
      if (!file) return null;
      try {
        return await readDoc(file);
      } catch (e) {
        electron.dialog.showErrorBox('Kagiz', `Could not open ${file}\n${e.message}`);
        return null;
      }
    });

    const parentOf = (event) => windowOfSender(event.sender) || undefined;

    // "Open" dialog for any kind of file -> [{ path, name, bytes }]
    ipcMain.handle('kagiz:pick', async (event, req) => {
      const opts = {
        properties: req.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
        filters: filtersOf(req.kind),
      };
      const win = parentOf(event);
      const res = win ? await electron.dialog.showOpenDialog(win, opts) : await electron.dialog.showOpenDialog(opts);
      if (res.canceled) return [];
      return Promise.all(res.filePaths.map(readDoc));
    });

    // Returns the path that was written, or null when the user cancelled the dialog.
    ipcMain.handle('kagiz:save-file', async (event, req) => {
      let target = req.path;
      if (!target) {
        const opts = { defaultPath: req.suggestedName, filters: filtersOf(req.kind) };
        const win = parentOf(event);
        const res = win ? await electron.dialog.showSaveDialog(win, opts) : await electron.dialog.showSaveDialog(opts);
        if (res.canceled || !res.filePath) return null;
        target = res.filePath;
      }
      await writeSafely(target, req.bytes);
      return target;
    });

    // Several files into one folder the user picks. Existing files get " (2)", " (3)" appended.
    ipcMain.handle('kagiz:save-many', async (event, req) => {
      const opts = { title: 'Choose a folder', buttonLabel: 'Save here', properties: ['openDirectory', 'createDirectory'] };
      const win = parentOf(event);
      const res = win ? await electron.dialog.showOpenDialog(win, opts) : await electron.dialog.showOpenDialog(opts);
      if (res.canceled || !res.filePaths[0]) return false;
      for (const f of req.files) {
        const safe = path.basename(f.name);
        const ext = path.extname(safe);
        const stem = safe.slice(0, safe.length - ext.length);
        let target = path.join(res.filePaths[0], safe);
        for (let n = 2; await fs.access(target).then(() => true, () => false); n++) {
          target = path.join(res.filePaths[0], `${stem} (${n})${ext}`);
        }
        await fs.writeFile(target, f.bytes);
      }
      void electron.shell.openPath(res.filePaths[0]);
      return true;
    });

    ipcMain.on('kagiz:open-external', (_event, url) => {
      if (typeof url === 'string' && /^(https?:|mailto:)/i.test(url)) void electron.shell.openExternal(url);
    });

    ipcMain.on('kagiz:has-doc', (event, hasDoc) => {
      if (hasDoc) empty.delete(event.sender.id);
      else empty.add(event.sender.id);
    });

    // ----- tabs: what the page reports about its document -----
    ipcMain.on('kagiz:doc-state', (event, st) => {
      const tab = wcTabs.get(event.sender.id);
      if (!tab || !st || typeof st !== 'object') return;
      tab.hasDoc = !!st.hasDoc;
      if (tab.hasDoc) {
        tab.expectUntil = 0;
        tab.name = typeof st.name === 'string' ? st.name.slice(0, 260) : null;
        tab.path = typeof st.path === 'string' && path.isAbsolute(st.path) ? st.path : null;
      } else if (!tab.pendingDoc && !isExpecting(tab)) {
        tab.name = null;
        tab.path = null;
      }
      tab.dirty = tab.hasDoc && !!st.dirty;
      // A document handed to the tab that failed to load (damaged file, password cancelled):
      // the page was busy loading and finished without a document, so the tab is free again.
      if (st.busy) tab.sawBusy = true;
      else {
        if (tab.sawBusy && !tab.hasDoc && !tab.pendingDoc && isExpecting(tab)) {
          tab.expectUntil = 0;
          tab.name = null;
          tab.path = null;
          // A waking tab whose file no longer opens shows the page (and its message) at once.
          if (tab.waking) wakeDone(tab);
        }
        tab.sawBusy = false;
      }
      tab.sleepBlocked = null;
      scheduleSleep();
      refresh(tab.w);
      // "Close document" in a window with other tabs closes the tab with it.
      if (st.closed === true && !tab.hasDoc && tab.w.tabs.length > 1 && !tab.w.forceClose) tab.view.webContents.close();
    });

    ipcMain.handle('kagiz:open-paths', async (event, paths) => {
      if (!TABBED || !Array.isArray(paths)) return [];
      const tab = wcTabs.get(event.sender.id);
      const out = [];
      for (const p of paths) {
        if (typeof p !== 'string' || !path.isAbsolute(p)) {
          out.push({ ok: false, reason: 'error', message: 'Not a file path.' });
          continue;
        }
        const r = await queueOpen(p, { w: tab ? tab.w : undefined });
        out.push({ ...r, here: !!tab && r.tabId === tab.id });
      }
      return out;
    });

    // ----- tabs: sleeping and waking (see "sleeping tabs") -----
    ipcMain.on('kagiz:tabs-snapshot', (event, seq, snap) => {
      const wait = snapWaits.get(seq);
      if (wait && wait.wcId === event.sender.id) wait.done(cleanSnapshot(snap));
    });
    // A woken page asks once what to go back to.
    ipcMain.handle('kagiz:tabs-take-restore', (event) => {
      const tab = wcTabs.get(event.sender.id);
      if (!tab || !tab.restore) return null;
      const r = tab.restore;
      tab.restore = null;
      return { current: r.current, zoom: r.zoom, fit: r.fit, sidebar: r.sidebar };
    });
    ipcMain.on('kagiz:tabs-restored', (event) => {
      const tab = wcTabs.get(event.sender.id);
      if (tab) wakeDone(tab);
    });

    ipcMain.on('kagiz:new-tab', (event) => {
      const tab = wcTabs.get(event.sender.id);
      if (tab && alive(tab.w)) createTab(tab.w, null);
    });

    // ----- tabs: the strip -----
    const stripWin = (event) => {
      const w = stripOwners.get(event.sender.id);
      return alive(w) ? w : null;
    };
    const stripTab = (w, id) => {
      const t = tabsById.get(id);
      return t && t.w === w ? t : null;
    };
    ipcMain.on('tabs:ready', (event) => {
      const w = stripWin(event);
      if (w) pushStrip(w);
    });
    ipcMain.on('tabs:activate', (event, id) => {
      const w = stripWin(event);
      const t = w && stripTab(w, id);
      if (t && !w.asking) activate(t);
    });
    ipcMain.on('tabs:close', (event, id) => {
      const w = stripWin(event);
      const t = w && stripTab(w, id);
      if (t) void requestCloseTab(t);
    });
    // "Try again" on a tab whose file could not be reopened.
    ipcMain.on('tabs:wake', (event, id) => {
      const w = stripWin(event);
      const t = w && stripTab(w, id);
      if (t && t.asleep) {
        t.wakeError = null;
        void wake(t);
      }
    });
    ipcMain.on('tabs:new', (event) => {
      const w = stripWin(event);
      if (w) createTab(w, null);
    });
    ipcMain.on('tabs:move', (event, id, index) => {
      const w = stripWin(event);
      if (w && Number.isInteger(index)) moveTab(w, id, index);
    });
    ipcMain.on('tabs:menu', (event, id, pos) => {
      const w = stripWin(event);
      const t = w && stripTab(w, id);
      if (t && pos) tabMenu(w, t, pos);
    });
    ipcMain.on('tabs:overflow', (event, pos) => {
      const w = stripWin(event);
      if (w && pos) overflowMenu(w, pos);
    });

    // ----- reading a known path (recent files) -----
    ipcMain.handle('kagiz:read-path', async (_event, file) => {
      if (typeof file !== 'string' || !path.isAbsolute(file)) return { ok: false, reason: 'error', message: 'Not a file path.' };
      try {
        return { ok: true, doc: await readDoc(file) };
      } catch (e) {
        return { ok: false, reason: e && e.code === 'ENOENT' ? 'missing' : 'error', message: String((e && e.message) || e) };
      }
    });

    ipcMain.on('kagiz:show-in-folder', (_event, file) => {
      if (typeof file === 'string' && path.isAbsolute(file)) electron.shell.showItemInFolder(file);
    });

    ipcMain.on('kagiz:new-window', () => {
      if (TABBED) newWindowWithTab();
      else createWindow();
    });
    ipcMain.on('kagiz:exit', () => {
      if (TABBED) void exitAll();
      else app.quit();
    });

    ipcMain.on('kagiz:default-apps', () => {
      if (process.platform === 'win32') void electron.shell.openExternal('ms-settings:defaultapps');
    });

    // ----- appearance: 'system' | 'light' | 'dark' -----
    ipcMain.handle('kagiz:appearance-get', () => ({ source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors }));
    ipcMain.handle('kagiz:appearance-set', (_event, value) => {
      if (!APPEARANCES.includes(value)) return { source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors };
      nativeTheme.themeSource = value;
      writeAppearance(value);
      return { source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors };
    });

    // ----- graphics: 'saver' | 'smooth'. `running` is what this run uses; a change applies at the next start. -----
    ipcMain.handle('kagiz:graphics-get', () => ({ saved: readGraphics(), running: graphicsNow }));
    ipcMain.handle('kagiz:graphics-set', (_event, value) => {
      if (GRAPHICS.includes(value)) writePref('graphics', value);
      return { saved: readGraphics(), running: graphicsNow };
    });

    ipcMain.handle('kagiz:app-info', () => ({
      name: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
    }));

    // ----- printing -----
    // The page has put its print sheets into a hidden container; this shows the system
    // print dialog (printer choice, copies) for them. Resolves { ok, reason }.
    // event.sender is the tab that asked, so the active tab is the one printed.
    ipcMain.handle('kagiz:print', (event, opts) => {
      const o = opts && typeof opts === 'object' ? opts : {};
      const req = { silent: false, printBackground: true, margins: { marginType: 'none' } };
      if (typeof o.landscape === 'boolean') req.landscape = o.landscape;
      if (o.pageSize && Number.isFinite(o.pageSize.width) && Number.isFinite(o.pageSize.height)) {
        req.pageSize = { width: Math.round(o.pageSize.width), height: Math.round(o.pageSize.height) };
      }
      // A tab that is printing never goes to sleep.
      const tab = wcTabs.get(event.sender.id);
      if (tab) tab.printing++;
      const settle = (v) => {
        if (tab) tab.printing = Math.max(0, tab.printing - 1);
        return v;
      };
      // Test runs never open a real print dialog (it would block the run and could reach a printer).
      if (ANY_TEST) return new Promise((resolve) => setTimeout(() => resolve(settle({ ok: true, reason: '' })), 300));
      return new Promise((resolve) => {
        try {
          event.sender.print(req, (ok, reason) => resolve(settle({ ok, reason: reason || '' })));
        } catch (e) {
          resolve(settle({ ok: false, reason: String((e && e.message) || e) }));
        }
      });
    });

    // Test runs only: what the print dialog would receive, as a PDF, so tests can inspect page count and size.
    ipcMain.handle('kagiz:test-print-pdf', async (event) => {
      if (!ANY_TEST) return null;
      return new Uint8Array(await event.sender.printToPDF({ printBackground: true, preferCSSPageSize: true }));
    });

    // ----- crash recovery copies -----
    ipcMain.handle('kagiz:recovery-write', async (event, req) => {
      if (!req || !validOwner(req.owner) || !(req.bytes instanceof Uint8Array)) return false;
      await fs.mkdir(recoveryDir(), { recursive: true });
      const meta = {
        owner: req.owner,
        name: typeof req.name === 'string' ? req.name.slice(0, 260) : 'document.pdf',
        path: typeof req.path === 'string' ? req.path : null,
        savedAt: Date.now(),
        size: req.bytes.length,
      };
      await writeSafely(path.join(recoveryDir(), `${req.owner}.pdf`), req.bytes);
      await fs.writeFile(path.join(recoveryDir(), `${req.owner}.json`), JSON.stringify(meta));
      const owners = recoveryOwners.get(event.sender.id) ?? new Set();
      owners.add(req.owner);
      recoveryOwners.set(event.sender.id, owners);
      return true;
    });

    // Copies left by an earlier run that did not end cleanly (not those of tabs that are open now).
    ipcMain.handle('kagiz:recovery-list', async () => {
      const live = new Set([...recoveryOwners.values()].flatMap((s) => [...s]));
      let names = [];
      try {
        names = await fs.readdir(recoveryDir());
      } catch {
        return [];
      }
      const out = [];
      for (const n of names.filter((x) => x.endsWith('.json'))) {
        try {
          const meta = JSON.parse(await fs.readFile(path.join(recoveryDir(), n), 'utf8'));
          if (!validOwner(meta.owner) || live.has(meta.owner)) continue;
          await fs.access(path.join(recoveryDir(), `${meta.owner}.pdf`));
          out.push({ owner: meta.owner, name: meta.name, path: meta.path || undefined, savedAt: meta.savedAt, size: meta.size });
        } catch {}
      }
      return out.sort((a, b) => b.savedAt - a.savedAt);
    });

    ipcMain.handle('kagiz:recovery-read', async (_event, owner) => {
      if (!validOwner(owner)) return null;
      try {
        const meta = JSON.parse(await fs.readFile(path.join(recoveryDir(), `${owner}.json`), 'utf8'));
        const bytes = await fs.readFile(path.join(recoveryDir(), `${owner}.pdf`));
        return { path: meta.path || undefined, name: meta.name, bytes };
      } catch {
        return null;
      }
    });

    ipcMain.on('kagiz:recovery-clear', (event, owner) => {
      if (!validOwner(owner)) return;
      forgetRecovery(owner);
      recoveryOwners.get(event.sender.id)?.delete(owner);
    });

    // ----- test-only hooks for the tabbed shell (exposed to the strip page) -----
    if (TEST_TABS) {
      ipcMain.handle('tabs-test:answers', (_e, list) => {
        testAnswers.splice(0, testAnswers.length, ...(Array.isArray(list) ? list : []));
        return true;
      });
      ipcMain.handle('tabs-test:questions', () => testQuestions.splice(0));
      ipcMain.handle('tabs-test:metrics', () => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name || '', serviceName: m.serviceName || '', ws: m.memory.workingSetSize, priv: m.memory.privateBytes, cpu: m.cpu.percentCPUUsage, cum: m.cpu.cumulativeCPUUsage, wakeups: m.cpu.idleWakeupsPerSecond })));
      ipcMain.handle('tabs-test:state', () =>
        [...wins].filter(alive).map((w) => ({
          strip: w.strip.webContents.id,
          title: w.win.getTitle(),
          bounds: w.win.getBounds(),
          fullscreen: w.win.isFullScreen(),
          stripVisible: !w.fullscreen,
          active: w.active ? w.active.id : null,
          tabs: w.tabs.map((t) => ({ id: t.id, name: t.name, path: t.path, dirty: t.dirty, hasDoc: t.hasDoc, visible: !!t.view && t.view.getVisible(), bounds: t.view ? t.view.getBounds() : null, asleep: t.asleep, waking: t.waking, wakeError: t.wakeError, sleepBlocked: t.sleepBlocked, wcId: t.wcId })),
        })),
      );
      ipcMain.handle('tabs-test:do', async (event, what, arg) => {
        const w = stripOwners.get(event.sender.id);
        const t = arg && tabsById.get(arg.id);
        if (what === 'detach') return !!(t && detachTab(t));
        if (what === 'closeOthers') return t ? closeTabs(t.w, t.w.tabs.filter((x) => x !== t)) : false;
        if (what === 'closeWindow') return alive(w) ? (await confirmWindow(w)) && (destroyWindow(w), true) : false;
        if (what === 'open') return queueOpen(arg.path, { w });
        // Sleeping tabs: put one to sleep now (same rules as the timer; '' = asleep, else why not).
        if (what === 'sleep') return t ? trySleep(t) : 'no tab';
        if (what === 'activate') return t ? (activate(t), true) : false;
        // Keyboard input through the same path as real keys (CDP key events skip before-input-event's preventDefault).
        if (what === 'key') {
          const target = arg.id ? tabsById.get(arg.id) : alive(w) ? w.active : null;
          const wc = arg.strip ? w.strip.webContents : target && target.view && target.view.webContents;
          if (!wc) return false;
          wc.focus();
          const modifiers = arg.modifiers || [];
          wc.sendInputEvent({ type: 'keyDown', keyCode: arg.keyCode, modifiers });
          wc.sendInputEvent({ type: 'keyUp', keyCode: arg.keyCode, modifiers });
          return true;
        }
        return null;
      });
      // A picture of the whole window: the strip above the active tab.
      ipcMain.handle('tabs-test:capture', async (event) => {
        const w = stripOwners.get(event.sender.id);
        if (!alive(w)) return null;
        const parts = [];
        const grab = async (wc) => {
          try {
            return await wc.capturePage();
          } catch (e) {
            throw new Error(`capture of ${wc === w.strip.webContents ? 'strip' : 'document'} failed: ${e.message}`);
          }
        };
        if (!w.fullscreen) parts.push(await grab(w.strip.webContents));
        if (w.active && w.active.view) parts.push(await grab(w.active.view.webContents));
        const sizes = parts.map((p) => p.getSize());
        const width = Math.max(...sizes.map((s) => s.width));
        const height = sizes.reduce((a, s) => a + s.height, 0);
        const out = Buffer.alloc(width * height * 4);
        let y = 0;
        parts.forEach((p, i) => {
          const bmp = p.toBitmap();
          const { width: pw, height: ph } = sizes[i];
          for (let r = 0; r < ph; r++) bmp.copy(out, ((y + r) * width) * 4, r * pw * 4, (r + 1) * pw * 4);
          y += ph;
        });
        return electron.nativeImage.createFromBitmap(out, { width, height }).toPNG().toString('base64');
      });
    }

    // Windows task list ("New window" in the taskbar right-click menu), installed builds only.
    if (!ANY_TEST && app.isPackaged && process.platform === 'win32') {
      app.setUserTasks([
        { program: process.execPath, arguments: '--new-window', iconPath: process.execPath, iconIndex: 0, title: 'New window', description: 'Open an empty Kagiz window' },
      ]);
    }

    const files = pdfArgs(process.argv);
    if (!TABBED) {
      if (files.length) files.forEach((f) => createWindow(f));
      else createWindow();
      return;
    }
    // One window; the first file goes into its empty tab, every further file gets its own tab.
    const w = newWindowWithTab();
    files.forEach((f) => openFromOutside(f, { w }));
  });

  app.on('window-all-closed', () => app.quit());
}
