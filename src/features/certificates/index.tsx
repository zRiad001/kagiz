// Certificate-based digital signatures: create a digital ID, sign with it, and check
// the signatures of an open file. Everything runs on this computer.
// (The drawn/typed "Sign" belongs to another feature; names here always say
// "digital" so the two are never confused.)
//
// At startup only the small result store is loaded; node-forge, the signer, the
// verifier, the dialogs and the panel load when they are first needed.
import { FileKey, FileSignature, ShieldCheck, ShieldOff } from 'lucide-react';
import { lazyComponent, watchFeatureStore, whenActive, type Feature } from '../api';
import { state } from '../app';
import { hasSignatureFields, useCerts, watchDocument } from './store';

const run = () => import('./run');

watchDocument();
watchFeatureStore(useCerts);

const usePlacing = () => useCerts((s) => s.placing !== null);

const feature: Feature = {
  id: 'certificates',
  commands: [
    {
      id: 'certificates.sign',
      title: 'Sign with digital ID',
      description: 'Seal the file with a certificate so any later change shows up',
      group: 'sign',
      icon: FileSignature,
      keywords: 'digital signature certificate p12 pfx pkcs12 seal certify cryptographic electronic signature',
      run: async () => (await run()).signWithCertificate(),
    },
    {
      id: 'certificates.create',
      title: 'Create digital ID',
      description: 'Make your own certificate file (.p12) for digital signatures',
      group: 'sign',
      icon: FileKey,
      needsDoc: false,
      keywords: 'certificate self-signed p12 pfx pkcs12 key digital signature',
      run: async () => (await run()).createDigitalId(),
    },
    {
      id: 'certificates.show',
      title: 'Show digital signatures',
      group: 'view',
      icon: ShieldCheck,
      hidden: true,
      keywords: 'verify validate check certificate signatures',
      run: () => state().setSidebar('certificates'),
    },
    {
      id: 'certificates.remove',
      title: 'Remove digital signatures',
      description: 'Take certificate signatures and signature fields out of the file',
      group: 'protect',
      icon: ShieldOff,
      keywords: 'unsign delete certificate signature field',
      enabled: () => hasSignatureFields(),
      disabledReason: () => (hasSignatureFields() ? null : 'This document has no digital signatures'),
      run: async () => (await run()).removeSignatures(),
    },
  ],
  sidePanels: [
    {
      id: 'certificates',
      title: 'Digital signatures',
      icon: ShieldCheck,
      order: 6,
      width: 300,
      visible: hasSignatureFields,
      component: lazyComponent(() => import('./Panel').then((m) => m.SignaturesPanel)),
    },
  ],
  // the "drag a box" step of a visible signature: nothing loads until it starts
  pageLayers: [{ id: 'certificates.place', component: whenActive(usePlacing, () => import('./Place').then((m) => m.PlaceLayer)) }],
  overlays: [whenActive(usePlacing, () => import('./Place').then((m) => m.PlaceBar))],
  onDocumentChange: () => useCerts.getState().placing?.resolve(null),
};

// test handle for scripts/ui-test.mjs (development builds only): loads on first read
if (import.meta.env.DEV) {
  let handle: unknown = null;
  let loading = false;
  Object.defineProperty(window, '__kagizCerts', {
    configurable: true,
    get() {
      if (!handle && !loading) {
        loading = true;
        void import('./testHandle').then((m) => (handle = m.handle));
      }
      return handle ?? undefined;
    },
  });
}

export default feature;
