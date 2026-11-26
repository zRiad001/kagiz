// Test handle for scripts/ui-test.mjs (development builds only), loaded the first time a
// test reads window.__kagizCerts.
import { docResults, useCerts } from './store';
import { hooks } from './hooks';
import { createId, openId } from './identity';
import { removeSignatureFields } from './remove';
import { buildCms, signPdf } from './sign';
import { describe } from './verdict';
import { findSignatures } from './verify';

export const handle = { createId, openId, signPdf, buildCms, findSignatures, describe, removeSignatureFields, hooks, useCerts, docResults };
