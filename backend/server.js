import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import { createClient } from '@supabase/supabase-js'
import ws from 'ws'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { parseStatement } from './parsers/index.js'
import { bulkImport } from './importer.js'

const { PORT = 3000, SUPABASE_URL, SUPABASE_ANON_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('Missing SUPABASE_URL / SUPABASE_ANON_KEY in backend/.env')
  process.exit(1)
}

const app = express()
app.use(cors())
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } })

// Build a supabase client scoped to the caller's access token. RLS then enforces
// that all reads/writes are limited to this user's rows — no service-role needed.
function clientForToken(token) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
    // Node < 22 has no global WebSocket; supabase-js eagerly inits a realtime
    // client, so supply the ws transport even though we don't use realtime.
    realtime: { transport: ws },
  })
}

app.get('/api/health', (_req, res) => res.json({ ok: true }))

app.post('/api/import', upload.single('file'), async (req, res) => {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
    if (!token) return res.status(401).json({ error: 'Missing Authorization bearer token' })
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' })

    const supabase = clientForToken(token)
    const { data: userData, error: userErr } = await supabase.auth.getUser()
    if (userErr || !userData?.user) return res.status(401).json({ error: 'Invalid or expired session' })

    const { bankName = '', accountType = 'debit', accountName = '' } = req.body
    if (!accountName) return res.status(400).json({ error: 'accountName is required' })

    const transactions = await parseStatement({
      buffer: req.file.buffer,
      filename: req.file.originalname,
      bank: bankName,
      accountType,
      accountName,
    })

    const result = await bulkImport(supabase, userData.user.id, transactions)
    res.json({ ...result, parsed: transactions.length })
  } catch (err) {
    console.error('[import]', err)
    res.status(err.status || 500).json({ error: err.message })
  }
})

// In production, serve the built frontend from this same process so there is a
// single service on a single origin (the dev-only Vite proxy is not involved).
// The /api routes above take precedence; every other path falls back to the
// SPA's index.html so client-side routing works on refresh/deep links.
const distDir = join(dirname(fileURLToPath(import.meta.url)), '../frontend/dist')
if (existsSync(distDir)) {
  app.use(express.static(distDir))
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    res.sendFile(join(distDir, 'index.html'))
  })
}

// Bind to 0.0.0.0 in production so other devices on the LAN can reach the Pi;
// keep localhost-only in dev. Set HOST explicitly to override.
const HOST = process.env.HOST || (existsSync(distDir) ? '0.0.0.0' : 'localhost')
app.listen(PORT, HOST, () => {
  console.log(`Budget Monitor on http://${HOST}:${PORT}`)
  if (existsSync(distDir)) console.log(`Serving frontend from ${distDir}`)
})
