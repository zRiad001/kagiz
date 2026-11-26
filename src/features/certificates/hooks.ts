// Test seams for scripts/ui-test.mjs: the system file dialogs cannot be driven from a
// test, so a test may answer them instead. Only set from development builds.
export const hooks: {
  save: ((name: string, bytes: Uint8Array) => Promise<string | boolean>) | null;
  pick: (() => Promise<{ name: string; bytes: Uint8Array }[]>) | null;
} = { save: null, pick: null };
