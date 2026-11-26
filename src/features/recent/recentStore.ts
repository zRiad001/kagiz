// The list of recently opened files, kept in localStorage (desktop app only: a browser never knows paths).
import { create } from 'zustand';

export interface RecentEntry {
  name: string;
  path: string;
  /** milliseconds since 1970 */
  openedAt: number;
}

const KEY = 'kagiz.recent';
export const MAX_RECENT = 12;

function load(): RecentEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e) => e && typeof e.path === 'string' && typeof e.name === 'string' && Number.isFinite(e.openedAt))
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

function save(list: RecentEntry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: the list just will not survive a restart */
  }
}

const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

interface RecentStore {
  list: RecentEntry[];
  /** read the list again (another window may have changed it) */
  reload: () => void;
  add: (path: string, name: string) => void;
  remove: (path: string) => void;
  clear: () => void;
}

export const useRecent = create<RecentStore>((set) => ({
  list: load(),
  reload: () => set({ list: load() }),
  add: (path, name) => {
    // Re-read first so two windows do not overwrite each other's entries.
    const rest = load().filter((e) => !samePath(e.path, path));
    const list = [{ name, path, openedAt: Date.now() }, ...rest].slice(0, MAX_RECENT);
    save(list);
    set({ list });
  },
  remove: (path) => {
    const list = load().filter((e) => !samePath(e.path, path));
    save(list);
    set({ list });
  },
  clear: () => {
    save([]);
    set({ list: [] });
  },
}));

/** "Just now", "12 minutes ago", "Yesterday", "3 days ago", then a date. */
export function relativeTime(then: number, now = Date.now()): string {
  const sec = Math.max(0, Math.round((now - then) / 1000));
  if (sec < 45) return 'Just now';
  const min = Math.round(sec / 60);
  if (min < 60) return min === 1 ? '1 minute ago' : `${min} minutes ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const startOf = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();
  const days = Math.round((startOf(now) - startOf(then)) / 86_400_000);
  if (days <= 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  const sameYear = new Date(then).getFullYear() === new Date(now).getFullYear();
  return new Date(then).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
}

/** Folder part of a path, without the file name. */
export const folderOf = (p: string) => {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return i > 0 ? p.slice(0, i) : p;
};
