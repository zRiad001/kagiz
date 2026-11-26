// Every feature's index file in one module, so the build puts all feature metadata in a
// single chunk that loads right after the core (instead of ~50 tiny requests). Index
// files hold metadata only; their code loads through dynamic import() when used.
import type { Feature } from '../api';

export const featureModules = import.meta.glob<{ default: Feature }>('../*/index.{ts,tsx}', { eager: true });
