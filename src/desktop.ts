// Present only when the app runs inside the desktop shell (see electron/preload.cjs).
// Feature code should not use this directly: go through src/platform.ts, which
// also covers the browser.
import type { FileKind, PickedFile } from './platform';

/** 'smooth' uses the graphics card (the default); 'saver' draws with the processor: least memory, less fluid scrolling */
export type Graphics = 'saver' | 'smooth';

export interface DiskDoc {
  path?: string;
  name: string;
  bytes: Uint8Array;
}

export interface RecoveryInfo {
  owner: string;
  name: string;
  path?: string;
  savedAt: number;
  size: number;
}

export type ReadPathResult = { ok: true; doc: DiskDoc } | { ok: false; reason: 'missing' | 'error'; message: string };

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
}

export interface TabDocState {
  name: string | null;
  path: string | null;
  dirty: boolean;
  hasDoc: boolean;
  busy: boolean;
  /** true once, right after the user closed the document (not on a reload) */
  closed?: boolean;
}

export type OpenInTabResult =
  | { ok: true; focused?: boolean; /** it is (or went into) the tab that asked */ here: boolean }
  | { ok: false; reason: 'missing' | 'error'; message: string };

/** Where a tab was, kept while it sleeps (see "sleeping tabs" in electron/main.cjs). */
export interface TabRestore {
  current: number;
  zoom?: number;
  fit?: string | null;
  sidebar?: string | null;
}

/** The page's answer before it is put to sleep: ok = nothing would be lost. */
export interface TabSnapshot extends TabRestore {
  ok: boolean;
  reason: string;
}

export type Appearance = 'system' | 'light' | 'dark';

interface DesktopApi {
  initial: () => Promise<DiskDoc | null>;
  pick: (req: { kind: FileKind; multiple: boolean }) => Promise<PickedFile[]>;
  saveFile: (req: { path?: string; suggestedName: string; bytes: Uint8Array; kind: FileKind }) => Promise<string | null>;
  saveMany: (req: { files: { name: string; bytes: Uint8Array }[] }) => Promise<boolean>;
  openExternal: (url: string) => void;
  pathFor: (file: File) => string;
  setHasDoc: (hasDoc: boolean) => void;
  onOpen: (cb: (doc: DiskDoc) => void) => void;
  readPath: (path: string) => Promise<ReadPathResult>;
  showInFolder: (path: string) => void;
  newWindow: () => void;
  exit: () => void;
  openDefaultAppsSettings: () => void;
  appInfo: () => Promise<AppInfo>;
  print: (opts: { landscape?: boolean; pageSize?: { width: number; height: number } }) => Promise<{ ok: boolean; reason: string }>;
  testPrintToPdf: () => Promise<Uint8Array | null>;
  recovery: {
    write: (req: { owner: string; name: string; path?: string; bytes: Uint8Array }) => Promise<boolean>;
    list: () => Promise<RecoveryInfo[]>;
    read: (owner: string) => Promise<DiskDoc | null>;
    clear: (owner: string) => void;
  };
  appearance?: {
    get: () => Promise<{ source: Appearance; dark: boolean }>;
    set: (value: Appearance) => Promise<{ source: Appearance; dark: boolean }>;
  };
  graphics?: {
    get: () => Promise<{ saved: Graphics; running: Graphics }>;
    set: (value: Graphics) => Promise<{ saved: Graphics; running: Graphics }>;
  };
  /** true when this page is one tab of a tabbed window */
  tabbed?: boolean;
  tabs?: {
    report: (state: TabDocState) => void;
    openPaths: (paths: string[]) => Promise<OpenInTabResult[]>;
    newTab: () => void;
    onCloseDoc: (cb: () => void) => void;
    onSnapshot?: (cb: () => TabSnapshot) => void;
    takeRestore?: () => Promise<TabRestore | null>;
    restored?: () => void;
  };
}

export const desktop = (window as unknown as { desktop?: DesktopApi }).desktop;

export const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
