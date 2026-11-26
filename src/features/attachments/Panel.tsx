import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { Download, File as FileIcon, Paperclip, Trash2 } from 'lucide-react';
import { Button, IconButton, openMenu, type MenuItem } from '../app';
import { attachFiles, formatSize, removeAttachment, saveAll, saveOne } from './ops';
import { useAttachments, type Attached } from './store';
import './attachments.css';

export function AttachmentsPanel() {
  const items = useAttachments((s) => s.items);
  const loading = useAttachments((s) => s.loading);
  const selected = useAttachments((s) => s.selected);
  const list = useRef<HTMLDivElement>(null);
  const keepFocus = useRef(false);

  const focusId = selected && items.some((i) => i.id === selected) ? selected : (items[0]?.id ?? null);
  const select = (id: string | null) => useAttachments.setState({ selected: id });

  // keyboard focus follows the selection while the user is in the list
  useEffect(() => {
    const want = keepFocus.current;
    keepFocus.current = false;
    if (!list.current || !(want || list.current.contains(document.activeElement))) return;
    const id = selected && items.some((i) => i.id === selected) ? selected : items[0]?.id;
    if (id) (list.current.querySelector(`[data-id="${CSS.escape(id)}"]`) as HTMLElement | null)?.focus();
  }, [selected, items]);

  const menuFor = (a: Attached): MenuItem[] => [
    { label: 'Save as…', icon: Download, shortcut: 'Enter', run: () => void saveOne(a) },
    'separator',
    { label: 'Remove from document', icon: Trash2, shortcut: 'Delete', danger: true, run: () => void removeAttachment(a) },
  ];

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = items.findIndex((x) => x.id === focusId);
    const row = items[i];
    let handled = true;
    switch (e.key) {
      case 'ArrowDown':
        select(items[Math.min(items.length - 1, i + 1)]?.id ?? null);
        break;
      case 'ArrowUp':
        select(items[Math.max(0, i - 1)]?.id ?? null);
        break;
      case 'Home':
        select(items[0]?.id ?? null);
        break;
      case 'End':
        select(items[items.length - 1]?.id ?? null);
        break;
      case 'Enter':
        if (row) void saveOne(row);
        break;
      case 'Delete':
        if (row) void removeAttachment(row);
        break;
      case 'ContextMenu': {
        const el = row && list.current?.querySelector(`[data-id="${CSS.escape(row.id)}"]`);
        if (row && el) openMenu(el, menuFor(row));
        break;
      }
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
      keepFocus.current = true;
    }
  };

  return (
    <div className="att">
      <div className="att-bar">
        <Button variant="quiet" icon={Paperclip} onClick={() => void attachFiles()} title="Attach one or more files to this document">
          Attach a file
        </Button>
        <span className="att-gap" />
        {items.length > 1 && (
          <Button variant="quiet" icon={Download} onClick={() => void saveAll(items)} title="Save every attachment into a folder or a zip file">
            Save all
          </Button>
        )}
      </div>

      {loading && !items.length && <p className="side-empty">Reading attachments…</p>}
      {!loading && !items.length && (
        <p className="side-empty">
          Nothing is attached to this document. Attached files travel inside the PDF, like email attachments. Use Attach a file to
          add one.
        </p>
      )}

      {items.length > 0 && (
        <>
          <div className="side-scroll att-list" role="listbox" aria-label="Attachments" ref={list} onKeyDown={onKey}>
            {items.map((a) => (
              <div
                key={a.id}
                data-id={a.id}
                role="option"
                aria-selected={a.id === selected}
                tabIndex={a.id === focusId ? 0 : -1}
                className={`att-row${a.id === selected ? ' is-selected' : ''}`}
                title={`${a.name} (${formatSize(a.size)})${a.description ? `\n${a.description}` : ''}`}
                onFocus={() => {
                  if (useAttachments.getState().selected !== a.id) select(a.id);
                }}
                onClick={() => select(a.id)}
                onDoubleClick={() => void saveOne(a)}
                onContextMenu={(e: MouseEvent) => {
                  e.preventDefault();
                  select(a.id);
                  openMenu({ x: e.clientX, y: e.clientY }, menuFor(a));
                }}
              >
                <FileIcon size={16} className="att-icon" aria-hidden />
                <span className="att-text">
                  <span className="att-name">{a.name}</span>
                  <span className="att-meta">
                    {formatSize(a.size)}
                    {a.description ? ` · ${a.description}` : ''}
                  </span>
                </span>
                <span className="att-actions">
                  <IconButton icon={Download} label={`Save ${a.name}`} small onClick={(e) => { e.stopPropagation(); void saveOne(a); }} />
                  <IconButton icon={Trash2} label={`Remove ${a.name}`} small onClick={(e) => { e.stopPropagation(); void removeAttachment(a); }} />
                </span>
              </div>
            ))}
          </div>
          <p className="att-note">
            Kagiz never opens attached files, because they can carry harmful programs. Save one,
            then open it yourself if you trust where it came from.
          </p>
        </>
      )}
    </div>
  );
}
