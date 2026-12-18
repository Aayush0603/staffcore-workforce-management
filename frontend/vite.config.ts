import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { resolveApiBaseUrl } from './src/config/apiConfig.ts'

// https://vite.dev/config/
export default defineConfig(({ mode, command }) => {
  if (command === 'build' && mode === 'production') {
    const env = loadEnv(mode, process.cwd(), '')
    const viteApiUrl = process.env.VITE_API_URL ?? env.VITE_API_URL
    resolveApiBaseUrl(viteApiUrl, true)
  }

  return {
    plugins: [react()],
  }
})
