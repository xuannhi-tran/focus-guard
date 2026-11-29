import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/*
 * Vite config for the Focus Guard Custom UI gadget.
 *
 * `base: './'` makes every asset path in the built index.html relative
 * (./assets/...). Forge serves the resource from its own folder inside an
 * iframe, so absolute paths such as /assets/... would not load.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    // This folder is what manifest.yml's `gadget-resource` points at.
    outDir: 'build',
    emptyOutDir: true,
  },
});
