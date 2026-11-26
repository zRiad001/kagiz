// File access that works the same in the desktop app and in a browser tab.
import { zipSync } from 'fflate';
import { desktop } from './desktop';

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
  /** real location on disk, desktop app only */
  path?: string;
}

export interface FileKind {
  /** shown in the dialog: 'PNG image' */
  description: string;
  /** without dots: ['png'] */
  extensions: string[];
  mime?: string;
}

export const PDF_KIND: FileKind = { description: 'PDF document', extensions: ['pdf'], mime: 'application/pdf' };

/** Asks the user for one or more files. Resolves to [] when they cancel. */
export async function pickFiles(kind: FileKind, multiple = false): Promise<PickedFile[]> {
  if (desktop) return desktop.pick({ kind, multiple });
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    // ['*'] means any file: leaving accept empty is the only way to say that in a browser
    if (!kind.extensions.includes('*')) input.accept = kind.extensions.map((e) => `.${e}`).join(',');
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      resolve(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

function download(bytes: Uint8Array, name: string, mime = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Saves one file through a "save as" dialog. Returns the written path (desktop),
 * true (browser) or false when the user cancelled. Pass `path` to overwrite a
 * known location without asking (desktop only).
 */
export async function saveFile(req: {
  suggestedName: string;
  bytes: Uint8Array;
  kind: FileKind;
  path?: string;
}): Promise<string | boolean> {
  if (desktop) return (await desktop.saveFile(req)) ?? false;
  const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<any> }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: req.suggestedName,
        types: [
          {
            description: req.kind.description,
            accept: { [req.kind.mime ?? 'application/octet-stream']: req.kind.extensions.map((e) => `.${e}`) },
          },
        ],
      });
      const w = await handle.createWritable();
      await w.write(req.bytes);
      await w.close();
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
      throw e;
    }
  }
  download(req.bytes, req.suggestedName, req.kind.mime);
  return true;
}

/**
 * Saves several files at once. Desktop: the user picks a folder and every file is
 * written into it. Browser: one zip named `${zipName}.zip`. False = cancelled.
 */
export async function saveFiles(files: { name: string; bytes: Uint8Array }[], zipName: string): Promise<boolean> {
  if (!files.length) return false;
  if (desktop) return desktop.saveMany({ files });
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f.name] = f.bytes;
  download(zipSync(entries, { level: 0 }), `${zipName}.zip`, 'application/zip');
  return true;
}

/** Opens a web link in the system browser. */
export function openExternal(url: string) {
  if (!/^(https?:|mailto:)/i.test(url)) return;
  if (desktop) desktop.openExternal(url);
  else window.open(url, '_blank', 'noopener');
}

/* ---------- desktop shell helpers (no-ops or fallbacks in a browser tab) ---------- */

export type { AppInfo, RecoveryInfo, ReadPathResult } from './desktop';

/** True when the app runs in the desktop shell and knows real file paths. */
export const hasDesktop = !!desktop;

/** Reads a file by its path (desktop only). Resolves a failure result in the browser. */
export async function readPath(path: string) {
  if (!desktop) return { ok: false as const, reason: 'error' as const, message: 'Files can only be opened by path in the desktop app.' };
  return desktop.readPath(path);
}

/** Shows a file in Explorer with the file selected (desktop only). */
export function showInFolder(path: string) {
  desktop?.showInFolder(path);
}

/** A new empty window. In a browser tab: a new tab. */
export function newWindow() {
  if (desktop) desktop.newWindow();
  else window.open(location.pathname, '_blank', 'noopener');
}

/** Closes every window and quits (asks about unsaved changes first). In a browser tab: closes the tab if the browser allows it. */
export function exitApp() {
  if (desktop) desktop.exit();
  else window.close();
}

/** Opens Windows' "Default apps" settings page (desktop on Windows only). */
export function openDefaultAppsSettings() {
  desktop?.openDefaultAppsSettings();
}

/** Name, version and engine versions of the running app. */
export async function appInfo() {
  if (desktop) return desktop.appInfo();
  return { name: 'Kagiz', version: String(import.meta.env.MODE === 'production' ? 'web build' : 'development build'), electron: '', chrome: '' };
}

/**
 * Shows the system print dialog for the print sheets that are already in the page.
 * Resolves false when the user cancelled or printing failed.
 */
export async function printPage(opts: { landscape?: boolean; pageSize?: { width: number; height: number } } = {}): Promise<boolean> {
  if (desktop) {
    const r = await desktop.print(opts);
    return r.ok;
  }
  await new Promise<void>((resolve) => {
    window.addEventListener('afterprint', () => resolve(), { once: true });
    window.print();
  });
  return true;
}

/** Test runs only: the printed pages as PDF bytes. */
export async function printToPdfForTest(): Promise<Uint8Array | null> {
  return desktop ? desktop.testPrintToPdf() : null;
}

/* ---------- tabs (desktop shell only) ---------- */

export type { OpenInTabResult, TabDocState } from './desktop';

/** True when this page is one tab of a tabbed desktop window. */
export const inTabs = !!(desktop?.tabbed && desktop.tabs);

/** Tells the tab strip what this tab shows (name, path, unsaved changes). No-op outside tabs. */
export function reportTabState(state: import('./desktop').TabDocState) {
  if (inTabs) desktop!.tabs!.report(state);
}

/**
 * Opens files by path, each in its own tab (a file that is already open is focused, an
 * empty tab is reused). Outside tabs it resolves failures, so callers fall back.
 */
export async function openPathsInTabs(paths: string[]): Promise<import('./desktop').OpenInTabResult[]> {
  if (!inTabs) return paths.map(() => ({ ok: false as const, reason: 'error' as const, message: 'Tabs are not available.' }));
  return desktop!.tabs!.openPaths(paths);
}

/** A new empty tab in this window. */
export function newTab() {
  if (inTabs) desktop!.tabs!.newTab();
}

/** The shell asks this tab to close its document; unsaved changes were already confirmed. */
export function onTabCloseDocument(cb: () => void) {
  if (inTabs) desktop!.tabs!.onCloseDoc(cb);
}

export type { TabRestore, TabSnapshot } from './desktop';

/** Sleeping tabs: the shell asks this before it puts a hidden tab to sleep. No-op outside tabs. */
export function onTabSnapshot(cb: () => import('./desktop').TabSnapshot) {
  if (inTabs) desktop!.tabs!.onSnapshot?.(cb);
}

/** After a sleeping tab woke up: where it was (asked once), or null. */
export async function takeTabRestore(): Promise<import('./desktop').TabRestore | null> {
  return inTabs && desktop!.tabs!.takeRestore ? desktop!.tabs!.takeRestore() : null;
}

/** The woken tab is back where it was; the shell shows it. */
export function tabRestored() {
  if (inTabs) desktop!.tabs!.restored?.();
}

/** Crash-recovery copies (desktop only; everything is a no-op in a browser tab). */
export const recovery = {
  write: async (req: { owner: string; name: string; path?: string; bytes: Uint8Array }) => (desktop ? desktop.recovery.write(req) : false),
  list: async () => (desktop ? desktop.recovery.list() : []),
  read: async (owner: string) => (desktop ? desktop.recovery.read(owner) : null),
  clear: (owner: string) => desktop?.recovery.clear(owner),
};

/* ---------- graphics mode (desktop only) ---------- */

export type { Graphics } from './desktop';

/** True when the shell lets the user choose between memory saver and smooth scrolling. */
export const canSetGraphics = !!desktop?.graphics;

/** `saved` is the choice, `running` what this run uses (a change applies at the next start). */
export async function getGraphics(): Promise<{ saved: import('./desktop').Graphics; running: import('./desktop').Graphics }> {
  return desktop?.graphics ? desktop.graphics.get() : { saved: 'smooth', running: 'smooth' };
}

export async function setGraphics(value: import('./desktop').Graphics): Promise<void> {
  await desktop?.graphics?.set(value);
}

/* ---------- appearance (desktop only) ---------- */

export type { Appearance } from './desktop';

/** True when the shell can switch between system, light and dark (not in a browser tab). */
export const canSetAppearance = !!desktop?.appearance;

/** The saved appearance choice. 'system' in a browser tab. */
export async function getAppearance(): Promise<import('./desktop').Appearance> {
  return desktop?.appearance ? (await desktop.appearance.get()).source : 'system';
}

/** Saves the choice and applies it to every window and tab at once. No-op in a browser tab. */
export async function setAppearance(value: import('./desktop').Appearance): Promise<void> {
  await desktop?.appearance?.set(value);
}
