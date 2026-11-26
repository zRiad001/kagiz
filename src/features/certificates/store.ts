// Per-document signature results and the session memory of the signing dialogs.
import { create } from 'zustand';
import { useFeatures, whenIdle } from '../api';
import { getSource, state, useStore } from '../app';
import { mayHaveSignatures } from './sniff';
import type { SigEntry } from './verify';

export interface SourceResult {
  status: 'checking' | 'done' | 'error';
  entries: SigEntry[];
  error?: string;
}

export const PLACE_TOOL = 'certificates.place';

export interface Placement {
  page: number;
  rect: [number, number, number, number];
}

interface CertState {
  /** keyed by source id (a source's bytes never change, so results stay valid) */
  results: Record<string, SourceResult>;
  /** a pending "drag a box" step */
  placing: { name: string; resolve: (p: Placement | null) => void } | null;
}

export const useCerts = create<CertState>(() => ({ results: {}, placing: null }));

/** Session memory of the signing dialog (never the password). */
export const memory = {
  idFile: null as { name: string; bytes: Uint8Array } | null,
  reason: '',
  location: '',
  visible: false,
  /** password of an ID created in this session, so signing right after needs no retyping */
  freshPassword: null as { bytes: Uint8Array; password: string } | null,
};

const sourceIds = () => [...new Set(useStore.getState().pages.map((p) => p.srcId))];

/** Signature fields of the open document, per source in page order. */
export function docResults(): { srcId: string; name: string; result: SourceResult }[] {
  const res = useCerts.getState().results;
  return sourceIds()
    .filter((id) => res[id])
    .map((id) => {
      let name = 'document';
      try {
        name = getSource(id).name;
      } catch {
        /* source dropped */
      }
      return { srcId: id, name, result: res[id] };
    });
}

export const hasSignatureFields = () => docResults().some((r) => r.result.entries.length > 0);
export const signedCount = () => docResults().reduce((n, r) => n + r.result.entries.filter((e) => e.signed).length, 0);

/** The Sidebar reads visible() while rendering; nudge it when our answer changes. */
function refreshSidebar() {
  useFeatures.setState((s) => ({ features: [...s.features] }));
}

const inFlight = new Set<string>();

export async function scanSource(srcId: string) {
  const cur = useCerts.getState().results[srcId];
  if ((cur && cur.status !== 'checking') || inFlight.has(srcId)) return;
  let bytes: Uint8Array;
  try {
    bytes = getSource(srcId).bytes;
  } catch {
    return;
  }
  if (!mayHaveSignatures(bytes)) {
    useCerts.setState((s) => ({ results: { ...s.results, [srcId]: { status: 'done', entries: [] } } }));
    return;
  }
  inFlight.add(srcId);
  useCerts.setState((s) => ({ results: { ...s.results, [srcId]: { status: 'checking', entries: [] } } }));
  let r: SourceResult;
  try {
    // the parser (pdf-lib walk + DER) loads only for files that may hold a signature
    const { findSignatures } = await import('./verify');
    r = { status: 'done', entries: await findSignatures(bytes) };
  } catch (e) {
    console.error('signature check failed', e);
    r = { status: 'error', entries: [], error: (e as Error)?.message ?? String(e) };
  } finally {
    inFlight.delete(srcId);
  }
  useCerts.setState((s) => ({ results: { ...s.results, [srcId]: r } }));
  refreshSidebar();
}

/** Checks every new source of the document; drops results of sources no longer used. */
export function watchDocument() {
  let last = '';
  let lastPages: unknown = null;
  let cancelScan: (() => void) | null = null;
  const run = () => {
    const pages = useStore.getState().pages;
    if (pages === lastPages) return;
    lastPages = pages;
    const ids = sourceIds();
    const sig = ids.join(',');
    if (sig === last) return;
    last = sig;
    const keep = new Set(ids);
    const res = useCerts.getState().results;
    const dropped = Object.keys(res).filter((id) => !keep.has(id));
    if (dropped.length) {
      const next = { ...res };
      for (const id of dropped) delete next[id];
      useCerts.setState({ results: next });
      refreshSidebar();
    }
    // off the first-paint path: scan when the renderer is idle, once per source; until
    // then a new source reads as "checking" (cheap, no file access)
    const fresh = ids.filter((id) => !useCerts.getState().results[id]);
    if (fresh.length) {
      useCerts.setState((s) => ({ results: { ...s.results, ...Object.fromEntries(fresh.map((id) => [id, { status: 'checking', entries: [] } as SourceResult])) } }));
    }
    cancelScan?.();
    cancelScan = whenIdle(() => {
      cancelScan = null;
      for (const id of ids) void scanSource(id);
    });
  };
  useStore.subscribe(run);
  run();
}

/** Starts the "drag a box" step. Resolves null when the user cancels. */
export function placeBox(name: string): Promise<Placement | null> {
  useCerts.getState().placing?.resolve(null);
  const s = state();
  if (s.mode !== 'read') s.setMode('read');
  return new Promise((resolve) => {
    useCerts.setState({
      placing: {
        name,
        resolve: (p) => {
          useCerts.setState({ placing: null });
          if (state().tool === PLACE_TOOL) state().setTool('select');
          resolve(p);
        },
      },
    });
    s.setTool(PLACE_TOOL);
  });
}
