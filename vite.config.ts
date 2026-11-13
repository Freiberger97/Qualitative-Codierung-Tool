import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  // sql.js wird erst bei Bedarf geladen; vorab bündeln vermeidet Neuladen im Dev-Server
  optimizeDeps: { include: ['sql.js'] },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});
