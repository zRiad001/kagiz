import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Chunking (measured, see the optimisation report):
// - Startup loads the core plus ONE chunk with every feature's metadata
//   (src/features/_registry/all.ts imports all index files; ~8 scripts instead of ~80).
// - Whatever a feature imports dynamically on use (dialogs, engines, the edit-content
//   interpreter, the Noto fonts) keeps its own lazily loaded chunk. The big rarely used
//   libraries get a chunk of their own with a readable name.
// - strictExecutionOrder: modules are initialised when first needed, in spec order.
//   Code that is bundled but never reached at startup is not run, which saved ~0.9 MB
//   of JS heap at startup in the measurements.
const VENDOR: [name: string, test: RegExp][] = [
  ['vendor-forge', /[\\/]node_modules[\\/]node-forge[\\/]/],
  ['vendor-docx', /[\\/]node_modules[\\/](docx|jszip|xml-js|xml|nanoid|hash\.js)[\\/]/],
  ['vendor-diff', /[\\/]node_modules[\\/]diff[\\/]/],
  ['vendor-tesseract', /[\\/]node_modules[\\/](tesseract\.js|is-url|bmp-js|regenerator-runtime|wasm-feature-detect|zlibjs|is-electron)[\\/]/],
];

export default defineConfig({
  plugins: [react()],
  server: { port: 5273, strictPort: true },
  build: {
    target: 'esnext',
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          groups: VENDOR.map(([name, test]) => ({ name, test })),
        },
      },
    },
  },
});
