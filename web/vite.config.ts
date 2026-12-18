import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same origin as in Docker (nginx), so no CORS is needed.
    proxy: { '/api': 'http://localhost:3000' },
  },
});
