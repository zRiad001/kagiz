import { useState } from 'react';
import { Check, Circle } from 'lucide-react';
import type { PDFDocument } from '@cantoo/pdf-lib';
import { Checkbox, Dialog, Field, TextInput, notify, openDialog, state } from '../app';
import { effectiveProtection, inheritedPassword, useProtect, type Protection } from './store';
import '../watermark/tools.css';
import './protect.css';

const MIN = 6;

function Rule({ met, children }: { met: boolean; children: string }) {
  const Icon = met ? Check : Circle;
  return (
    <li className={met ? 'is-met' : undefined}>
      <Icon size={13} aria-hidden />
      {children}
    </li>
  );
}

function ProtectDialog({ close }: { close: (p?: Protection) => void }) {
  const prev = useProtect.getState().settings;
  const [user, setUser] = useState(prev?.userPassword ?? '');
  const [user2, setUser2] = useState(prev?.userPassword ?? '');
  const [restrict, setRestrict] = useState(!!prev?.ownerPassword);
  const [owner, setOwner] = useState(prev?.ownerPassword ?? '');
  const [owner2, setOwner2] = useState(prev?.ownerPassword ?? '');
  const [allowPrint, setPrint] = useState(prev?.allowPrint ?? true);
  const [allowCopy, setCopy] = useState(prev?.allowCopy ?? true);
  const [allowEdit, setEdit] = useState(prev?.allowEdit ?? false);

  const longEnough = user.length >= MIN;
  const mixed = /[a-z]/i.test(user) && /\d/.test(user);
  const match = user.length > 0 && user === user2;
  const ownerOk = !restrict || (owner.length >= MIN && owner === owner2 && owner !== user);
  const ready = longEnough && match && ownerOk;

  return (
    <Dialog
      title="Protect with password"
      width={480}
      onClose={() => close()}
      onSubmit={() => close({ userPassword: user, ownerPassword: restrict ? owner : null, allowPrint, allowCopy, allowEdit })}
      submitLabel="Protect with password"
      submitDisabled={!ready}
    >
      <Field label="Password to open">
        <TextInput type="password" value={user} onChange={setUser} autoFocus />
      </Field>
      <Field label="Repeat password">
        <TextInput type="password" value={user2} onChange={setUser2} invalid={user2.length > 0 && !match} />
      </Field>
      <ul className="pw-rules" aria-label="Password rules">
        <Rule met={longEnough}>{`At least ${MIN} characters (required)`}</Rule>
        <Rule met={match}>Both entries are the same (required)</Rule>
        <Rule met={mixed}>Letters and numbers together make it stronger</Rule>
      </ul>
      <p className="dt-note">Nobody can open the file without this password, and Kagiz cannot recover a lost one. The protection is added when you save.</p>

      <div className="group">
        <Checkbox checked={restrict} onChange={setRestrict} label="Also limit printing, copying and editing" hint="People who open the file with the password above are held to these limits." />
        {restrict && (
          <>
            <p className="dt-note">The limits password is a second, separate password. Anyone who knows it can change or remove these limits later, so keep it apart from the one that opens the file.</p>
            <Field label="Limits password">
              <TextInput type="password" value={owner} onChange={setOwner} invalid={owner.length > 0 && owner === user} />
            </Field>
            <Field label="Repeat limits password">
              <TextInput type="password" value={owner2} onChange={setOwner2} invalid={owner2.length > 0 && owner !== owner2} />
            </Field>
            <ul className="pw-rules" aria-label="Limits password rules">
              <Rule met={owner.length >= MIN}>{`At least ${MIN} characters (required)`}</Rule>
              <Rule met={owner.length > 0 && owner === owner2}>Both entries are the same (required)</Rule>
              <Rule met={owner.length > 0 && owner !== user}>Different from the password that opens the file (required)</Rule>
            </ul>
            <Checkbox checked={allowPrint} onChange={setPrint} label="Allow printing" />
            <Checkbox checked={allowCopy} onChange={setCopy} label="Allow copying text and images" />
            <Checkbox checked={allowEdit} onChange={setEdit} label="Allow editing, comments and form filling" />
          </>
        )}
      </div>
    </Dialog>
  );
}

const randomPassword = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Save filter: encrypts the output with what Save will apply. */
export function encrypt(doc: PDFDocument) {
  const p = effectiveProtection()!;
  doc.encrypt({
    userPassword: p.userPassword,
    // without a separate permissions password the owner password is a throw-away, so nothing is limited
    ownerPassword: p.ownerPassword ?? randomPassword(),
    permissions: {
      printing: p.allowPrint ? 'highResolution' : false,
      copying: p.allowCopy,
      modifying: p.allowEdit,
      annotating: p.allowEdit,
      fillingForms: p.allowEdit,
      documentAssembly: p.allowEdit,
      contentAccessibility: true,
    },
  });
}

export async function protectWithPassword() {
  const p = await openDialog<Protection>((close) => <ProtectDialog close={close} />);
  if (!p) return;
  useProtect.setState({ settings: p, removed: false });
  state().markDirty();
  notify(inheritedPassword() !== null ? 'Password changed. It takes effect when you save' : 'Password protection added. It takes effect when you save');
}
