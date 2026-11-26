// The only bridge between the page and the operating system.
// The page-side typing of this object lives in src/desktop.ts.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  /** the file this window was launched with, or null */
  initial: () => ipcRenderer.invoke('kagiz:initial'),
  /** { kind, multiple } -> [{ path, name, bytes }] */
  pick: (req) => ipcRenderer.invoke('kagiz:pick', req),
  /** { path?, suggestedName, bytes, kind } -> written path, or null when cancelled */
  saveFile: (req) => ipcRenderer.invoke('kagiz:save-file', req),
  /** { files: [{ name, bytes }] } -> true when written into a folder the user picked */
  saveMany: (req) => ipcRenderer.invoke('kagiz:save-many', req),
  openExternal: (url) => ipcRenderer.send('kagiz:open-external', url),
  /** real path of a dropped or picked File ('' when it has none) */
  pathFor: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  setHasDoc: (hasDoc) => ipcRenderer.send('kagiz:has-doc', !!hasDoc),
  /** path -> { ok: true, doc } or { ok: false, reason: 'missing' | 'error', message } */
  readPath: (file) => ipcRenderer.invoke('kagiz:read-path', file),
  showInFolder: (file) => ipcRenderer.send('kagiz:show-in-folder', file),
  newWindow: () => ipcRenderer.send('kagiz:new-window'),
  exit: () => ipcRenderer.send('kagiz:exit'),
  openDefaultAppsSettings: () => ipcRenderer.send('kagiz:default-apps'),
  /** { name, version, electron, chrome } */
  appInfo: () => ipcRenderer.invoke('kagiz:app-info'),
  /** system print dialog for the print sheets already in the page; { ok, reason } */
  print: (opts) => ipcRenderer.invoke('kagiz:print', opts),
  /** test runs only: the printed pages as PDF bytes (null otherwise) */
  testPrintToPdf: () => ipcRenderer.invoke('kagiz:test-print-pdf'),
  recovery: {
    write: (req) => ipcRenderer.invoke('kagiz:recovery-write', req),
    list: () => ipcRenderer.invoke('kagiz:recovery-list'),
    read: (owner) => ipcRenderer.invoke('kagiz:recovery-read', owner),
    clear: (owner) => ipcRenderer.send('kagiz:recovery-clear', owner),
  },
  appearance: {
    /** -> { source: 'system' | 'light' | 'dark', dark: boolean } */
    get: () => ipcRenderer.invoke('kagiz:appearance-get'),
    /** 'system' | 'light' | 'dark' -> the same shape; saved and applied to every window */
    set: (value) => ipcRenderer.invoke('kagiz:appearance-set', value),
  },
  graphics: {
    /** -> { saved: 'saver' | 'smooth', running: 'saver' | 'smooth' } */
    get: () => ipcRenderer.invoke('kagiz:graphics-get'),
    /** saved now, used from the next start */
    set: (value) => ipcRenderer.invoke('kagiz:graphics-set', value),
  },
  onOpen: (cb) => ipcRenderer.on('kagiz:open-doc', (_e, doc) => cb(doc)),
  /** true when this page is one tab of a tabbed window (false in the classic test window) */
  tabbed: process.argv.includes('--kagiz-tabbed'),
  tabs: {
    /** { name, path, dirty, hasDoc, busy } of this tab's document */
    report: (state) => ipcRenderer.send('kagiz:doc-state', state),
    /** paths -> [{ ok: true, focused?, here } | { ok: false, reason, message }], each opened in its own tab */
    openPaths: (paths) => ipcRenderer.invoke('kagiz:open-paths', paths),
    newTab: () => ipcRenderer.send('kagiz:new-tab'),
    /** the shell asks this tab to close its document (unsaved changes were already confirmed) */
    onCloseDoc: (cb) => ipcRenderer.on('kagiz:tabs-close-doc', () => cb()),
    /** before a hidden tab sleeps the shell asks cb() for { ok, reason, current, zoom, fit, sidebar } */
    onSnapshot: (cb) =>
      ipcRenderer.on('kagiz:tabs-snapshot-req', (_e, seq) => {
        let snap;
        try {
          snap = cb();
        } catch (e) {
          snap = { ok: false, reason: String((e && e.message) || e) };
        }
        ipcRenderer.send('kagiz:tabs-snapshot', seq, snap);
      }),
    /** after waking: { current, zoom, fit, sidebar } to go back to, or null (asked once) */
    takeRestore: () => ipcRenderer.invoke('kagiz:tabs-take-restore'),
    /** the woken page is back where it was and may be shown */
    restored: () => ipcRenderer.send('kagiz:tabs-restored'),
  },
});
