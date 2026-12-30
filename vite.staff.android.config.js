import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const androidEnv = String(process.env.ANDROID_ENV || 'prod').toLowerCase();
const rawApiBase = String(process.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

// Strict environment isolation (Task 2):
// - prod always targets https://cwpdetailers.in (rejects localhost / LAN / http)
// - dev NEVER silently defaults to production
let apiBaseUrl = rawApiBase;
if (androidEnv === 'prod') {
  apiBaseUrl = rawApiBase || 'https://cwpdetailers.in';
  if (!/^https:\/\/cwpdetailers\.in$/i.test(apiBaseUrl)) {
    throw new Error(`[android-prod] Refusing non-production API origin: ${apiBaseUrl}`);
  }
} else {
  if (!apiBaseUrl) {
    apiBaseUrl = 'https://dev-api-not-configured.invalid';
  }
  if (/cwpdetailers\.in/i.test(apiBaseUrl) && !/dev|staging/i.test(apiBaseUrl)) {
    throw new Error(`[android-dev] Refusing to point dev APK at production origin: ${apiBaseUrl}`);
  }
}

export default defineConfig({
  root: path.resolve(__dirname, 'staff-react'),
  // CRITICAL: Relative base so Capacitor local WebView resolves ./assets/* instead of 404 /staff-react/assets/*
  base: './',
  plugins: [react(), tailwindcss()],
  define: {
    __CWP_API_BASE_URL__: JSON.stringify(apiBaseUrl),
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(apiBaseUrl),
    'import.meta.env.VITE_ANDROID_ENV': JSON.stringify(androidEnv),
    'import.meta.env.VITE_IS_ANDROID_CONTAINER': JSON.stringify('true'),
  },
  build: {
    outDir: path.resolve(__dirname, 'public/staff-android'),
    emptyOutDir: true,
    target: 'es2019',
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
});
