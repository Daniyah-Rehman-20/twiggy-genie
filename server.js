import express from 'express'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  profile,
  execute,
  specs,
  status,
  summary,
  requireThat,
} from './commerce.js'
import { respond } from './agent.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { voiceRoutes } from './speech.js'
const turns = new Map()
const db = new DatabaseSync(process.env.DB || 'twiggy.db')
db.exec(
  'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,salt TEXT,pass TEXT,state TEXT); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER,expires INTEGER)',
)
const sql = (s) => db.prepare(s)
const random = () => randomBytes(32).toString('hex')
const hash = (s) => createHash('sha256').update(s).digest('hex')
const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '64kb' }), express.static('public'))
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (
    req.headers.origin &&
    new URL(req.headers.origin).host !== req.headers.host
  )
    return res.sendStatus(403)
  next()
})
app.post(['/api/eval/token', '/api/signup', '/api/login'], async (req, res) => {
  const guest = req.path.endsWith('token'),
    login = req.path.endsWith('login')
  let uid,
    email = null,
    salt = random(),
    pass = null
  if (!guest) {
    email = z.email().max(254).parse(req.body.email).toLowerCase()
    const pw = z.string().min(8).max(128).parse(req.body.password)
    const row = sql('SELECT * FROM users WHERE email=?').get(email)
    pass = (
      await promisify(scrypt)(pw, login && row ? row.salt : salt, 64)
    ).toString('hex')
    if (login) {
      requireThat(
        row && timingSafeEqual(Buffer.from(pass), Buffer.from(row.pass)),
        'Invalid credentials',
      )
      uid = row.id
    }
  }
  if (!uid) {
    const state = { p: profile.parse(req.body), cart: {}, orders: [] }
    const result = sql(
      'INSERT OR IGNORE INTO users(email,salt,pass,state) VALUES (?,?,?,?)',
    ).run(email, salt, pass, JSON.stringify(state))
    requireThat(result.changes, 'Account exists')
    uid = result.lastInsertRowid
  }
  const token = random()
  sql('INSERT INTO sessions VALUES(?,?,?)').run(
    hash(token),
    uid,
    Date.now() + 86400000,
  )
  res.json({ token })
})
app.use((req, res, next) => {
  const key = hash(req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1] || '')
  const row = sql('SELECT uid FROM sessions WHERE hash=? AND expires>?').get(
    key,
    Date.now(),
  )
  if (!row) return res.status(401).json({ error: 'Sign in again' })
  req.key = key
  req.uid = row.uid
  next()
})
function read(req) {
  return JSON.parse(
    sql('SELECT state FROM users WHERE id=?').get(req.uid).state,
  )
}
// A chat turn stages all its MCP calls against one private snapshot.
// Standalone calls commit immediately. The snapshot commits by compare-and-swap.
function change(req, fn) {
  const id = req.get('x-genie-turn')
  if (id) {
    const turn = turns.get(id)
    requireThat(
      req.path === '/mcp' && turn && turn.key === req.key,
      'Invalid chat transaction',
    )
    return fn(turn.user)
  }
  const u = read(req),
    result = fn(u)
  sql('UPDATE users SET state=? WHERE id=?').run(JSON.stringify(u), req.uid)
  return result
}
voiceRoutes(app)
async function runTurn(req, input, send) {
  const id = random(),
    user = read(req),
    before = JSON.stringify(user)
  const client = new Client({ name: 'genie-web', version: '2.0.0' })
  const transport = new StreamableHTTPClientTransport(
    new URL('http://127.0.0.1:' + listener.address().port + '/mcp'),
    {
      requestInit: {
        headers: {
          Authorization: req.get('authorization'),
          'x-genie-turn': id,
        },
      },
    },
  )
  turns.set(id, { user, key: req.key })
  try {
    await client.connect(transport)
    const reply = await respond(user, input, async (tool, args = {}) => {
      const start = performance.now()
      const result = await client.callTool({ name: tool, arguments: args })
      send({
        tool,
        ok: !result.isError,
        ms: Math.round(performance.now() - start),
        transport: 'mcp',
      })
      if (result.isError) throw Error(result.content[0].text)
      return specs[tool][2].parse(result.structuredContent)
    })
    const saved = sql(
      'UPDATE users SET state=? WHERE id=? AND state=? AND EXISTS (SELECT 1 FROM sessions WHERE hash=? AND expires>?)',
    ).run(JSON.stringify(user), req.uid, before, req.key, Date.now())
    requireThat(
      saved.changes,
      'Your cart or session changed during this request. Please review it again.',
    )
    return reply
  } finally {
    turns.delete(id)
    await client.close().catch(() => {})
  }
}
app.post('/api/logout', (req, res) => {
  sql('DELETE FROM sessions WHERE hash=?').run(req.key)
  res.json({})
})
app.put('/api/profile', (req, res) =>
  res.json(
    change(req, (u) => {
      u.p = profile.parse(req.body)
      u.pending = u.ask = null
      requireThat(summary(u).total <= u.p.budget, 'Reduce your cart first')
      return u.p
    }),
  ),
)
function state(req) {
  const u = read(req)
  return {
    profile: u.p,
    cart: summary(u),
    orders: u.orders.slice(0, 10).map((o) => ({ ...o, status: status(o) })),
  }
}
app.get('/api/state', (req, res) => res.json(state(req)))
function stream(res) {
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  res.flushHeaders()
  return (x) => res.write('data: ' + JSON.stringify(x) + '\n\n')
}
app.get('/api/events', (req, res) => {
  const send = stream(res)
  let previous = ''
  const timer = setInterval(() => {
    if (
      !sql('SELECT uid FROM sessions WHERE hash=? AND expires>?').get(
        req.key,
        Date.now(),
      )
    )
      return res.end()
    const s = state(req),
      key = JSON.stringify(s)
    if (key !== previous) {
      send(s)
      previous = key
    }
  }, 1000)
  res.on('close', () => clearInterval(timer))
})
app.post('/api/chat', async (req, res) => {
  const input = z.string().trim().min(1).max(500).parse(req.body.text)
  const send = stream(res)
  let reply
  try {
    reply = await runTurn(req, input, send)
  } catch (e) {
    reply =
      e instanceof z.ZodError ? 'Please check the quantity (1–100).' : e.message
  }
  for (const chunk of reply.match(/\S+\s*/g) || []) {
    send({ chunk })
    if (process.env.DB !== ':memory:')
      await new Promise((done) => setTimeout(done, 23))
  }
  send({ state: state(req) })
  res.end()
})
app.post('/api/:tool', (req, res) =>
  res.json(change(req, (u) => execute(u, req.params.tool, req.body))),
)
app.post('/mcp', async (req, res) => {
  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' })
  for (const [name, [description, inputSchema, outputSchema]] of Object.entries(
    specs,
  )) {
    server.registerTool(
      name,
      { description, inputSchema, outputSchema },
      async (args) => {
        try {
          const data = change(req, (u) =>
            outputSchema.parse(execute(u, name, args)),
          )
          return {
            content: [{ type: 'text', text: JSON.stringify(data) }],
            structuredContent: data,
          }
        } catch (e) {
          return { isError: true, content: [{ type: 'text', text: e.message }] }
        }
      },
    )
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => server.close())
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
})
app.all('/mcp', (req, res) => res.sendStatus(405))
app.use((e, req, res, next) =>
  res.status(400).json({ error: e.issues?.[0]?.message || e.message }),
)
export const listener = app.listen(
  Number(process.env.PORT ?? 3000),
  process.env.HOST || '127.0.0.1',
  () => console.log('Twiggy on port', listener.address().port),
)
