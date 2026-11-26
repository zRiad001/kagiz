// Password protection: the pending settings (applied when the file is saved) and what we
// know about files that were protected when they were opened.
import { create } from 'zustand';
import { getSource, state } from '../app';

export interface Protection {
  userPassword: string;
  /** null = no separate permissions password */
  ownerPassword: string | null;
  allowPrint: boolean;
  allowCopy: boolean;
  allowEdit: boolean;
}

interface ProtectState {
  /** protection the user set in this session */
  settings: Protection | null;
  /** the user asked to drop the password the file came with */
  removed: boolean;
}

export const useProtect = create<ProtectState>(() => ({ settings: null, removed: false }));

export const reset = () => useProtect.setState({ settings: null, removed: false });

/**
 * The password the open document came with, or null. A protected file is unlocked
 * in memory when it is opened (src/doc.ts) and gets this password back on Save,
 * unless the user removed the protection or set a new one.
 */
export function inheritedPassword(): string | null {
  if (useProtect.getState().removed) return null;
  for (const id of new Set(state().pages.map((p) => p.srcId))) {
    const pw = getSource(id).password;
    if (pw !== undefined) return pw;
  }
  return null;
}

/** What Save will apply: the user's new settings, else the password the file came with. */
export function effectiveProtection(): Protection | null {
  const { settings } = useProtect.getState();
  if (settings) return settings;
  const pw = inheritedPassword();
  return pw === null ? null : { userPassword: pw, ownerPassword: null, allowPrint: true, allowCopy: true, allowEdit: true };
}
