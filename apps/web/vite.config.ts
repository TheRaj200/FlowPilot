import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const { PORT = '4000' } = loadEnv(mode, root, 'PORT')
  return {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (/[/\\]node_modules[/\\](react|react-dom|react-router|scheduler)[/\\]/.test(id)) return 'react-vendor'
            if (/[/\\]node_modules[/\\](@tanstack|zod)[/\\]/.test(id)) return 'query-vendor'
            return undefined
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      fs: { deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/.local/**'] },
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:' + PORT,
          configure: proxy => {
            proxy.on('proxyReq', proxyReq => {
              proxyReq.setHeader('Origin', 'http://127.0.0.1:5173')
            })
          },
        },
      },
    },
  }
})
