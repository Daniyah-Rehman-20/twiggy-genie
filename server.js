import express from 'express'
import { sql, engine } from './storage.js'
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
const random = () => randomBytes(32).toString('hex')
const hash = (s) => createHash('sha256').update(s).digest('hex')
const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '64kb' }), express.static('public'))
app.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (
    req.headers.origin &&
    new URL(req.headers.origin).host !== req.headers.host
  )
    return res.sendStatus(403)
  next()
})
app.get('/api/health', async (req, res) => {
  await sql('SELECT 1').get()
  res.json({ storage: engine, version: 3 })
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
    const row = await sql('SELECT * FROM users WHERE email=?').get(email)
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
    const result = await sql(
      'INSERT INTO users(email,salt,pass,state) VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id',
    ).get(email, salt, pass, JSON.stringify(state))
    requireThat(result, 'Account exists')
    uid = result.id
  }
  const token = random()
  await sql('INSERT INTO sessions VALUES(?,?,?)').run(
    hash(token),
    uid,
    Date.now() + 86400000,
  )
  res.json({ token })
})
app.use(async (req, res, next) => {
  const key = hash(req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1] || '')
  const row = await sql(
    'SELECT uid FROM sessions WHERE hash=? AND expires>?',
  ).get(key, Date.now())
  if (!row) return res.status(401).json({ error: 'Sign in again' })
  req.key = key
  req.uid = row.uid
  next()
})
async function read(req) {
  return JSON.parse(
    (await sql('SELECT state FROM users WHERE id=?').get(req.uid)).state,
  )
}
// A chat turn stages all its MCP calls against one private snapshot.
// Standalone calls commit immediately. The snapshot commits by compare-and-swap.
async function change(req, fn) {
  const id = req.get('x-genie-turn')
  if (id) {
    const turn = turns.get(id)
    requireThat(
      req.path === '/mcp' && turn && turn.key === req.key,
      'Invalid chat transaction',
    )
    return fn(turn.user)
  }
  const u = await read(req),
    before = JSON.stringify(u),
    result = fn(u)
  requireThat(
    (
      await sql('UPDATE users SET state=? WHERE id=? AND state=?').run(
        JSON.stringify(u),
        req.uid,
        before,
      )
    ).changes,
    'Cart changed. Review and retry.',
  )
  return result
}
voiceRoutes(app)
async function runTurn(req, input, send) {
  const id = random(),
    user = await read(req),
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
    const saved = await sql(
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
app.post('/api/logout', async (req, res) => {
  await sql('DELETE FROM sessions WHERE hash=?').run(req.key)
  res.json({})
})
app.put('/api/profile', async (req, res) =>
  res.json(
    await change(req, (u) => {
      u.p = profile.parse(req.body)
      u.pending = u.ask = null
      requireThat(summary(u).total <= u.p.budget, 'Reduce your cart first')
      return u.p
    }),
  ),
)
async function state(req) {
  const u = await read(req)
  return {
    profile: u.p,
    cart: summary(u),
    orders: u.orders.slice(0, 10).map((o) => ({ ...o, status: status(o) })),
  }
}
app.get('/api/state', async (req, res) => res.json(await state(req)))
function stream(res) {
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  res.flushHeaders()
  return (x) => res.write('data: ' + JSON.stringify(x) + '\n\n')
}
app.get('/api/events', (req, res) => {
  const send = stream(res)
  let previous = ''
  let polling = false
  const timer = setInterval(async () => {
    if (polling) return
    polling = true
    try {
      if (
        !(await sql('SELECT uid FROM sessions WHERE hash=? AND expires>?').get(
          req.key,
          Date.now(),
        ))
      )
        return res.end()
      const s = await state(req),
        key = JSON.stringify(s)
      if (key !== previous) {
        send(s)
        previous = key
      }
    } catch {
      res.end()
    } finally {
      polling = false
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
  send({ state: await state(req) })
  res.end()
})
app.post('/api/:tool', async (req, res) =>
  res.json(await change(req, (u) => execute(u, req.params.tool, req.body))),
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
          const data = await change(req, (u) =>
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
