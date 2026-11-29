import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/*
 * Vite config for the Focus Guard widget edit view.
 *
 * `base: './'` keeps asset paths relative, because Forge serves the resource
 * from its own folder inside an iframe.
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    // This folder is what manifest.yml's `widget-edit-resource` points at.
    outDir: 'build',
    emptyOutDir: true,
  },
});
