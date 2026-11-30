import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In production CloudFront routes /api/* to the Lambda; locally we proxy to the dev API.
    proxy: { '/api': `http://localhost:${process.env.API_PORT || 8787}` },
  },
});
