import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    host: true,
    port: 5173,
    watch: {
      // electron-builder ve Gradle, derleme sırasında bu klasörlere kilitli
      // geçici dosyalar yazıyor; izlenirse Vite `EBUSY` ile çöküyor.
      ignored: ['**/release/**', '**/android/**', '**/dist/**'],
    },
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-i18next', 'i18next'],
          vendor: ['@supabase/supabase-js', 'lucide-react'],
        },
      },
    },
  },
})
