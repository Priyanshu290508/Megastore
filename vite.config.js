import { resolve } from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  envDir: resolve(__dirname, '.'),
  envPrefix: 'VITE_',
  server: {
    host: 'localhost',
    port: 5174,
    strictPort: true,
    open: false,
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
      },
    },
  },
});
