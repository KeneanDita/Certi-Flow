import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

const api = { target: process.env.API_URL ?? 'http://127.0.0.1:3000', changeOrigin: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { conditions: ['@certiflow/source', ...defaultClientConditions] },
  // Same origin as the API, so refresh cookies stay SameSite=Strict.
  server: { port: 5173, strictPort: true, proxy: { '^(/t/[^/]+)?/api/': api } },
});
