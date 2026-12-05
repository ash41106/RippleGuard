import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const TARGETS = ['issue-panel', 'global-page'];

// One package, two Forge resources. The Vite "mode" selects the target:
//   vite build --mode issue-panel  -> build/issue-panel
//   vite build --mode global-page  -> build/global-page
export default defineConfig(({ mode }) => {
  const target = TARGETS.includes(mode) ? mode : 'issue-panel';
  return {
    root: resolve(here, 'src', target),
    base: './',
    publicDir: resolve(here, 'public'), // icon.svg is copied into each build root
    envDir: here,
    plugins: [react()],
    resolve: { alias: { '@shared': resolve(here, 'src/shared') } },
    define: { __RG_TARGET__: JSON.stringify(target) },
    build: {
      outDir: resolve(here, 'build', target),
      emptyOutDir: true,
      target: 'es2020',
      sourcemap: false,
      chunkSizeWarningLimit: 600,
      assetsInlineLimit: 0,
    },
    server: { port: target === 'global-page' ? 5174 : 5173, strictPort: false },
  };
});
