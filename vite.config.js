import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'admin-react'),
  base: '/admin-react/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: path.resolve(__dirname, 'public/admin-react'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'wouter'],
          'query-vendor': ['@tanstack/react-query'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/fonts': 'http://localhost:3000',
      '/cwp-logo.png': 'http://localhost:3000',
      '/icons': 'http://localhost:3000',
    },
  },
});
