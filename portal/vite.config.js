import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Port 5500 = the address Supabase already allows for sign-in redirects
// (reset links). strictPort: fail instead of silently moving to another port.
export default defineConfig({
  plugins: [react()],
  server: { port: 5500, strictPort: true },
  preview: { port: 5500, strictPort: true },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    globals: true,
    css: false,
  },
});
