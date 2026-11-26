import { useEffect } from 'react';
import { FileText } from 'lucide-react';
import { hasDesktop, inTabs, openPathsInTabs, readPath } from '../../platform';
import { notify, state } from '../app';
import { folderOf, relativeTime, useRecent, type RecentEntry } from './recentStore';
import './recent.css';

/**
 * Opens a recent file; a file that has been moved or deleted is reported and dropped from the list.
 * In the tabbed desktop window the file gets a tab of its own (or the tab it is already open in is shown).
 */
export async function openRecent(e: RecentEntry): Promise<boolean> {
  if (inTabs) {
    const [t] = await openPathsInTabs([e.path]);
    if (t.ok) return true;
    if (t.reason === 'missing') {
      useRecent.getState().remove(e.path);
      notify(`${e.name} is no longer in ${folderOf(e.path)}. It was removed from the list.`, 'error');
    } else {
      notify(`Could not open ${e.name}. ${t.message}`, 'error');
    }
    return false;
  }
  const r = await readPath(e.path);
  if (r.ok) {
    await state().openDocs([r.doc], 'replace');
    return true;
  }
  if (r.reason === 'missing') {
    useRecent.getState().remove(e.path);
    notify(`${e.name} is no longer in ${folderOf(e.path)}. It was removed from the list.`, 'error');
  } else {
    notify(`Could not open ${e.name}. ${r.message}`, 'error');
  }
  return false;
}

/** Keeps the list fresh: reads it on mount and when another window changes it. */
function useFreshList() {
  const list = useRecent((s) => s.list);
  useEffect(() => {
    useRecent.getState().reload();
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === 'kagiz.recent') useRecent.getState().reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return list;
}

/**
 * The list itself. `limit` cuts it for the small start sheet; `onPick` runs after a
 * file was opened (a dialog closes itself there).
 */
export function RecentList({ limit, onPick }: { limit?: number; onPick?: () => void }) {
  const list = useFreshList();
  const shown = limit ? list.slice(0, limit) : list;
  return (
    <ul className="recent-list">
      {shown.map((e) => (
        <li key={e.path}>
          <button
            type="button"
            className="recent-row"
            title={e.path}
            onClick={async () => {
              if (await openRecent(e)) onPick?.();
            }}
          >
            <FileText size={18} aria-hidden className="recent-icon" />
            <span className="recent-text">
              <span className="recent-name">{e.name}</span>
              <span className="recent-path">
                <bdi>{folderOf(e.path)}</bdi>
              </span>
            </span>
            <span className="recent-when">{relativeTime(e.openedAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Shown under the Open buttons on the start sheet. Nothing in a browser tab, nothing before the first file. */
export function RecentStart({ onShowAll }: { onShowAll: () => void }) {
  const list = useFreshList();
  if (!hasDesktop || list.length === 0) return null;
  return (
    <section className="recent-start" aria-label="Recent files">
      <div className="recent-head">
        <h2>Recent files</h2>
        <span className="recent-head-actions">
          {list.length > 4 && (
            <button type="button" className="recent-link" onClick={onShowAll}>
              Show all {list.length}
            </button>
          )}
          <button type="button" className="recent-link" onClick={() => useRecent.getState().clear()}>
            Clear list
          </button>
        </span>
      </div>
      <RecentList limit={4} />
    </section>
  );
}
