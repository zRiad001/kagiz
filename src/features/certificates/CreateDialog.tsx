import { useState } from 'react';
import { Dialog, Field, NumberInput, TextInput, notify, saveFile, type FileKind } from '../app';
import { createId } from './identity';
import { memory } from './store';
import { hooks } from './hooks';

export const ID_KIND: FileKind = { description: 'Digital ID', extensions: ['p12', 'pfx'], mime: 'application/x-pkcs12' };
const SAVE_KIND: FileKind = { description: 'Digital ID', extensions: ['p12'], mime: 'application/x-pkcs12' };

const last = { organisation: '', email: '', country: '', years: 3 };

export interface Created {
  name: string;
  fileName: string;
  bytes: Uint8Array;
  password: string;
}

const safeFile = (s: string) =>
  s
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'digital-id';

export function CreateIdDialog({ close }: { close: (r?: Created) => void }) {
  const [name, setName] = useState('');
  const [org, setOrg] = useState(last.organisation);
  const [email, setEmail] = useState(last.email);
  const [country, setCountry] = useState(last.country);
  const [years, setYears] = useState(last.years);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const countryBad = !!country.trim() && !/^[A-Za-z]{2}$/.test(country.trim());
  const emailBad = !!email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const yearsBad = !(years >= 1 && years <= 10 && Number.isInteger(years));
  const pwShort = pw.length > 0 && pw.length < 6;
  const mismatch = pw2.length > 0 && pw !== pw2;
  const ready = !!name.trim() && !countryBad && !emailBad && !yearsBad && pw.length >= 6 && pw === pw2 && !busy;

  const submit = async () => {
    if (!ready) return;
    setError(null);
    Object.assign(last, { organisation: org, email, country, years });
    try {
      setBusy('Making a new key…');
      const bytes = await createId({ name, organisation: org, email, country, years, password: pw }, (t) => setBusy(`${t}…`));
      setBusy('Saving…');
      const fileName = `${safeFile(name)}.p12`;
      const written = hooks.save ? await hooks.save(fileName, bytes) : await saveFile({ suggestedName: fileName, bytes, kind: SAVE_KIND });
      setBusy(null);
      if (!written) {
        setError('The digital ID was not saved. Choose Create digital ID again to save it, or Cancel.');
        return;
      }
      const shownName = typeof written === 'string' ? written.split(/[\\/]/).pop()! : fileName;
      memory.idFile = { name: shownName, bytes };
      memory.freshPassword = { bytes, password: pw };
      notify('Digital ID created');
      close({ name: name.trim(), fileName: shownName, bytes, password: pw });
    } catch (e) {
      console.error(e);
      setBusy(null);
      setError(`The digital ID could not be created. ${(e as Error)?.message ?? ''}`.trim());
    }
  };

  return (
    <Dialog
      title="Create digital ID"
      onClose={() => !busy && close()}
      onSubmit={() => void submit()}
      submitLabel="Create digital ID"
      submitDisabled={!ready}
      width={480}
      footerStart={
        busy ? (
          <span className="cs-busy" role="status">
            {busy}
          </span>
        ) : undefined
      }
    >
      <div className="cs-sign">
        <p className="dialog-text cs-explain">
          A digital ID lets you sign PDFs so that any later change to the file shows up. One made here is self-signed: it proves the file was not
          changed since you signed, but not who you are, because anyone can make one with any name.
        </p>
        <Field label="Your name">
          <TextInput value={name} onChange={setName} autoFocus placeholder="As it should appear on signatures" />
        </Field>
        <Field label="Organisation (optional)">
          <TextInput value={org} onChange={setOrg} />
        </Field>
        <Field label="Email (optional)" hint={emailBad ? 'This does not look like an email address' : undefined}>
          <TextInput value={email} onChange={setEmail} invalid={emailBad} />
        </Field>
        <Field label="Country (optional)" hint={countryBad ? 'Use the two-letter code, e.g. AZ, FR, DE' : 'Two-letter code, e.g. AZ'}>
          <TextInput value={country} onChange={setCountry} invalid={countryBad} />
        </Field>
        <Field label="Valid for" hint={yearsBad ? 'From 1 to 10 years' : undefined}>
          <NumberInput value={years} onChange={setYears} min={1} max={10} step={1} unit="years" />
        </Field>
        <Field label="Password" hint={pwShort ? 'At least 6 characters' : 'Needed every time you sign. It cannot be recovered.'}>
          <TextInput value={pw} onChange={setPw} type="password" invalid={pwShort} />
        </Field>
        <Field label="Repeat password" hint={mismatch ? 'The passwords do not match' : undefined}>
          <TextInput value={pw2} onChange={setPw2} type="password" invalid={mismatch} />
        </Field>
        {error && (
          <p className="cs-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
