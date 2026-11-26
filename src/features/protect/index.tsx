import { KeyRound, LockOpen } from 'lucide-react';
import { watchFeatureStore, type Feature } from '../api';
import { notify, state } from '../app';
import { effectiveProtection, reset, useProtect } from './store';

// Only the small store is needed up front (it decides the tick and the lock badge);
// the dialog and the encryption step load when they are used.
const impl = () => import('./Dialog');

watchFeatureStore(useProtect);

const feature: Feature = {
  id: 'protect',
  onDocumentChange: reset,
  saveFilter: {
    active: () => effectiveProtection() !== null,
    apply: async (doc) => (await impl()).encrypt(doc),
  },
  commands: [
    {
      id: 'protect.password',
      title: 'Protect with password',
      description: 'Ask for a password to open the file, and optionally limit printing, copying and editing',
      group: 'protect',
      icon: KeyRound,
      keywords: 'encrypt lock secure permissions',
      checked: () => effectiveProtection() !== null,
      run: async () => (await impl()).protectWithPassword(),
    },
    {
      id: 'protect.remove',
      title: 'Remove password protection',
      description: 'Save the file without a password',
      group: 'protect',
      icon: LockOpen,
      keywords: 'decrypt unlock password',
      enabled: () => effectiveProtection() !== null,
      disabledReason: () => (effectiveProtection() !== null ? null : 'This document has no password'),
      run: () => {
        // The file was already unlocked with its password when it was opened, so
        // nothing has to be asked again: just stop putting the password back.
        useProtect.setState({ settings: null, removed: true });
        state().markDirty();
        notify('Password protection removed. It takes effect when you save');
      },
    },
  ],
};

export default feature;
