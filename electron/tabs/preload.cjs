// Bridge for the tab strip page (electron/tabs/tabs.html). Plain script, no build step.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tabStrip', {
  /** cb({ tabs: [{ id, name, path, dirty, hasDoc }], active }) on every change */
  onState: (cb) => ipcRenderer.on('tabs:state', (_e, s) => cb(s)),
  ready: () => ipcRenderer.send('tabs:ready'),
  activate: (id) => ipcRenderer.send('tabs:activate', id),
  close: (id) => ipcRenderer.send('tabs:close', id),
  newTab: () => ipcRenderer.send('tabs:new'),
  /** "Try again" for a sleeping tab whose file could not be reopened */
  wake: (id) => ipcRenderer.send('tabs:wake', id),
  move: (id, index) => ipcRenderer.send('tabs:move', id, index),
  /** context menu of a tab at page coordinates { x, y } */
  menu: (id, pos) => ipcRenderer.send('tabs:menu', id, pos),
  /** list of every tab, for when they do not all fit */
  overflow: (pos) => ipcRenderer.send('tabs:overflow', pos),
});

// Test runs of the tabbed shell only (KAGIZ_TEST_TABS).
if (process.argv.includes('--kagiz-test-tabs')) {
  contextBridge.exposeInMainWorld('tabsTest', {
    answers: (list) => ipcRenderer.invoke('tabs-test:answers', list),
    questions: () => ipcRenderer.invoke('tabs-test:questions'),
    metrics: () => ipcRenderer.invoke('tabs-test:metrics'),
    state: () => ipcRenderer.invoke('tabs-test:state'),
    capture: () => ipcRenderer.invoke('tabs-test:capture'),
    do: (what, arg) => ipcRenderer.invoke('tabs-test:do', what, arg),
  });
}
