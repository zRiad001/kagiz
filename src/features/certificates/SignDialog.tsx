import { useRef, useState } from 'react';
import { FileKey, KeyRound } from 'lucide-react';
import { Button, Dialog, Field, Segmented, TextInput, docBaseName, openDialog, pickFiles } from '../app';
import { CreateIdDialog, ID_KIND, type Created } from './CreateDialog';
import { hooks } from './hooks';
import { openId, UnsupportedId, WrongPassword, type Identity } from './identity';
import { memory } from './store';

export interface SignRequest {
  id: Identity;
  reason: string;
  location: string;
  visible: boolean;
}

export function SignDialog({ close, existing }: { close: (r?: SignRequest) => void; existing: { total: number; broken: number } }) {
  const [file, setFile] = useState(memory.idFile);
  const [pw, setPw] = useState(() => (memory.idFile && memory.freshPassword?.bytes === memory.idFile.bytes ? memory.freshPassword.password : ''));
  const [reason, setReason] = useState(memory.reason);
  const [location, setLocation] = useState(memory.location);
  const [visible, setVisible] = useState(memory.visible);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; field: 'password' | 'file' } | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const focusPassword = () =>
    setTimeout(() => {
      const el = body.current?.closest('dialog')?.querySelector<HTMLInputElement>('input[type=password]');
      el?.focus();
      el?.select();
    }, 0);

  const choose = async () => {
    const got = hooks.pick ? await hooks.pick() : await pickFiles(ID_KIND, false);
    if (!got.length) return;
    setFile({ name: got[0].name, bytes: got[0].bytes });
    setPw('');
    setError(null);
    focusPassword();
  };

  const create = async () => {
    const made = await openDialog<Created>((c) => <CreateIdDialog close={c} />);
    if (!made) return;
    setFile({ name: made.fileName, bytes: made.bytes });
    setPw(made.password);
    setError(null);
  };

  const submit = async () => {
    if (!file || busy) return;
    setError(null);
    setBusy('Opening digital ID…');
    // let the busy text paint before the (synchronous) PKCS#12 decryption
    await new Promise((r) => setTimeout(r, 30));
    try {
      const id = await openId(file.bytes, pw);
      Object.assign(memory, { idFile: file, reason, location, visible });
      close({ id, reason, location, visible });
    } catch (e) {
      setBusy(null);
      if (e instanceof WrongPassword) {
        setError({ text: e.message, field: 'password' });
        focusPassword();
      } else if (e instanceof UnsupportedId) setError({ text: e.message, field: 'file' });
      else setError({ text: `This digital ID could not be opened. ${(e as Error)?.message ?? ''}`.trim(), field: 'file' });
    }
  };

  return (
    <Dialog
      title="Sign with digital ID"
      onClose={() => !busy && close()}
      onSubmit={() => void submit()}
      submitLabel={visible ? 'Continue to place box' : 'Sign and save copy'}
      submitDisabled={!file || !!busy}
      width={480}
      footerStart={
        busy ? (
          <span className="cs-busy" role="status">
            {busy}
          </span>
        ) : (
          <Button variant="quiet" icon={KeyRound} onClick={() => void create()}>
            Create a digital ID
          </Button>
        )
      }
    >
      <div ref={body} className="cs-sign">
        <p className="dialog-text cs-explain">
          A certificate signature seals the file: anyone can later check that it has not changed since you signed. To add a drawn or typed signature
          instead, use Sign.
        </p>
        <Field label="Digital ID">
          <span className="cs-file">
            <span className={`cs-file-name${file ? '' : ' is-none'}`} title={file?.name}>
              <FileKey size={15} aria-hidden />
              {file ? file.name : 'No digital ID chosen'}
            </span>
            <Button onClick={() => void choose()} data-autofocus={file ? undefined : true}>
              {file ? 'Change…' : 'Choose .p12 or .pfx file…'}
            </Button>
          </span>
        </Field>
        {error?.field === 'file' && (
          <p className="cs-error cs-error-under" role="alert">
            {error.text}
          </p>
        )}
        <Field label="Password" hint={error?.field === 'password' ? error.text : undefined}>
          <TextInput
            value={pw}
            onChange={(v) => {
              setPw(v);
              if (error?.field === 'password') setError(null);
            }}
            type="password"
            autoFocus={!!file}
            invalid={error?.field === 'password'}
          />
        </Field>
        <Field label="Reason (optional)">
          <TextInput value={reason} onChange={setReason} placeholder="e.g. I approve this document" />
        </Field>
        <Field label="Location (optional)">
          <TextInput value={location} onChange={setLocation} placeholder="e.g. Baku" />
        </Field>
        <Field
          label="Show on page"
          hint={
            visible
              ? 'Next, drag a box on the page where the signature should appear.'
              : 'The signature is listed in the Digital signatures panel only.'
          }
        >
          <Segmented
            label="Show on page"
            value={visible ? 'visible' : 'invisible'}
            onChange={(v) => setVisible(v === 'visible')}
            options={[
              { value: 'invisible', label: 'No, invisible' },
              { value: 'visible', label: 'Yes, in a box' },
            ]}
          />
        </Field>
        {existing.total > 0 && (
          <p className={`cs-note${existing.broken ? ' is-bad' : ''}`} role="note">
            {existing.broken
              ? 'Your edits have already changed this signed document, so its earlier signatures will show as changed in the signed copy.'
              : existing.total === 1
                ? 'The earlier signature in this document stays valid: the new one is added after it.'
                : `The ${existing.total} earlier signatures in this document stay valid: the new one is added after them.`}
          </p>
        )}
        <p className="cs-saveas" role="note">
          The signed document is saved as a separate copy, <b>{docBaseName()}-signed.pdf</b>. Do not edit that copy afterwards: any change, even
          saving it again, shows up as a change after signing.
        </p>
      </div>
    </Dialog>
  );
}
