import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `base: './'` keeps asset URLs relative so the production build works when
// served from any static host (python http.server, vite preview, file copy).
export default defineConfig({
  base: './',
  plugins: [react()],
})
