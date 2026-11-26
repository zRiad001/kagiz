import type { FileAnnot } from './Panel';

/** Annotations read from the opened file, per page (kept here so a document change can drop them without loading the panel). */
export const fileCache = new Map<string, Promise<FileAnnot[]>>();
