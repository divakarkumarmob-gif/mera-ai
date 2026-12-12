import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

// Only packages that have NO JavaScript entry in their npm publish go here.
// @capacitor-community/background-geolocation v1.2.26: ships only native Android/iOS code,
// no main/module/exports in package.json, no plugin.js in files[] — completely unresolvable by Vite.
// We access its native plugin via registerPlugin('BackgroundGeolocation') from @capacitor/core instead.
// capacitor-wifi: similarly broken publish.
const BROKEN_NATIVE_ONLY_PACKAGES = [
  'capacitor-wifi',
  '@capacitor-community/background-geolocation',
  '@capacitor/preferences',
];

export default defineConfig(({ mode }) => {
  // Only expose the single backend URL to the client bundle (supports VITE_BACKEND_URL or BACKEND_URL on Vercel)
  const env = loadEnv(mode, process.cwd(), '');
  const backendUrl = (env.VITE_BACKEND_URL || env.BACKEND_URL || process.env.VITE_BACKEND_URL || process.env.BACKEND_URL || '').trim();

  return {
    plugins: [react(), tailwindcss()],
    define: {
      __VITE_BACKEND_URL__: JSON.stringify(backendUrl),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    optimizeDeps: {
      exclude: ['motion', ...BROKEN_NATIVE_ONLY_PACKAGES],
    },
    build: {
      sourcemap: false,
      minify: 'esbuild',
      cssMinify: true,
      rollupOptions: {
        external: BROKEN_NATIVE_ONLY_PACKAGES,
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom'],
            'vendor-three': ['three'],
            'vendor-motion': ['motion'],
            'vendor-icons': ['lucide-react'],
          },
        },
      },
    },
  };
});
