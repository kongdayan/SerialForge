import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  define: { __SERIALFORGE_SINGLEFILE__: 'false' },
  plugins: [react()],
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        main: 'index.html',
        app: 'app/index.html',
      },
      output: { manualChunks: { react: ['react', 'react-dom/client'] } },
    },
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    css: true,
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
