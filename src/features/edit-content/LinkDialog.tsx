import { useState } from 'react';
import { Dialog, Field, NumberInput, openDialog, Segmented, state, TextInput } from '../app';
import type { LinkTarget } from './write';

let lastKind: 'url' | 'page' = 'url';

/** Turns what the user typed into a web address a reader can open. */
export function normaliseUrl(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  if (/^(https?|mailto|ftp):/i.test(t)) return t;
  if (/^[^@/]+@[^@/]+\.[a-z]{2,}$/i.test(t)) return `mailto:${t}`;
  if (/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t)) return `https://${t}`;
  return null;
}

function LinkDialog({ close }: { close: (t?: LinkTarget) => void }) {
  const count = state().pages.length;
  const [kind, setKind] = useState<'url' | 'page'>(lastKind);
  const [url, setUrl] = useState('');
  const [page, setPage] = useState(Math.min(count, state().current + 1));
  const okUrl = normaliseUrl(url);
  const okPage = Number.isInteger(page) && page >= 1 && page <= count;
  const valid = kind === 'url' ? !!okUrl : okPage;
  return (
    <Dialog
      title="Add link"
      submitLabel="Add link"
      submitDisabled={!valid}
      onClose={() => close()}
      onSubmit={() => {
        lastKind = kind;
        close(kind === 'url' ? { url: okUrl! } : { page: page - 1 });
      }}
      width={420}
    >
      <Field label="Link to">
        <Segmented
          label="Link to"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'url', label: 'Web address' },
            { value: 'page', label: 'Page' },
          ]}
        />
      </Field>
      {kind === 'url' ? (
        <Field label="Address" hint="e.g. example.com or name@example.com">
          <TextInput value={url} onChange={setUrl} autoFocus invalid={!!url.trim() && !okUrl} placeholder="https://" />
        </Field>
      ) : (
        <Field label="Page" hint={`1 to ${count}`}>
          <NumberInput value={page} onChange={setPage} min={1} max={count} step={1} />
        </Field>
      )}
    </Dialog>
  );
}

export const openLinkDialog = () => openDialog<LinkTarget>((close) => <LinkDialog close={close} />);
