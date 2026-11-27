import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/**
 * While developing, recorded beat maps are saved as beatmaps/<song>.json so
 * they're bundled into the app (and can be read or hand-edited). The folder
 * isn't watched, so saving one doesn't reload the page mid-song.
 */
function beatmapSaver(): Plugin {
  const dir = resolve(import.meta.dirname, 'beatmaps')
  return {
    name: 'beatmap-saver',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__beatmap', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          return res.end()
        }
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', async () => {
          try {
            const { name, map } = JSON.parse(body)
            const safe = String(name).replace(/[^a-z0-9-]/g, '').slice(0, 80) || 'song'
            if (!map || typeof map.trackId !== 'string' || !Array.isArray(map.beats)) throw new Error('bad map')
            await mkdir(dir, { recursive: true })
            await writeFile(resolve(dir, `${safe}.json`), JSON.stringify(map))
            res.statusCode = 200
            res.end('ok')
          } catch {
            res.statusCode = 400
            res.end('bad request')
          }
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    beatmapSaver(),
  ],
  // Spotify login redirects to http://127.0.0.1:5173/callback (it doesn't accept "localhost"),
  // so always serve exactly there.
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/beatmaps/**'] },
  },
})
