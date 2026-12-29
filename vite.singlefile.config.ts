import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  base: './',
  define: {
    __SERIALFORGE_SINGLEFILE__: 'true',
  },
  plugins: [react(), viteSingleFile()],
  worker: {
    format: 'iife',
  },
  build: {
    copyPublicDir: false,
    outDir: 'dist-single',
    target: 'es2022',
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
  },
});
