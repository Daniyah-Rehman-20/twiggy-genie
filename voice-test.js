import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
process.env.DB = ':memory:'
process.env.PORT = '0'
const { listener } = await import('./server.js')
if (!listener.listening) await new Promise((r) => listener.once('listening', r))
const base =
  process.env.TEST_URL || 'http://127.0.0.1:' + listener.address().port
const client = new Client({ name: 'voice-check', version: '1' })
const controller = new AbortController()
let token
async function request(path, body) {
  const raw = Buffer.isBuffer(body)
  const r = await fetch(base + '/api/' + path, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': raw ? 'audio/pcm' : 'application/json',
    },
    body: raw ? body : JSON.stringify(body),
  })
  if (!r.ok) throw Error(r.status + ' ' + (await r.text()).slice(0, 200))
  return r
}
async function hear(text) {
  const b = Buffer.from(await (await request('speak', { text })).arrayBuffer())
  assert.equal(b.toString('ascii', 0, 4), 'RIFF')
  const ratio = b.readUInt32LE(24) / 16000
  const pcm = Buffer.alloc(2 * Math.floor((b.length - 44) / 2 / ratio))
  for (let i = 0; i < pcm.length / 2; i++) {
    const start = Math.floor(i * ratio),
      end = Math.floor((i + 1) * ratio)
    let total = 0
    for (let j = start; j < end; j++) total += b.readInt16LE(44 + 2 * j)
    pcm.writeInt16LE(Math.round(total / (end - start)), 2 * i)
  }
  const transcript = (await (await request('transcribe', pcm)).json()).text
  console.log(text, '→', transcript)
  return transcript
}
async function send(text) {
  const events = (await (await request('chat', { text })).text())
    .trim()
    .split('\n\n')
    .map((x) => JSON.parse(x.slice(6)))
  const calls = events.filter((x) => x.tool)
  assert(calls.length && calls.every((c) => c.ok && c.transport === 'mcp'))
  console.log(calls.map((c) => c.tool).join(' → '))
  return events.at(-1).state
}
try {
  token = (
    await (
      await request('eval/token', {
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        budget: 3000,
      })
    ).json()
  ).token
  const headers = { Authorization: 'Bearer ' + token }
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers },
    }),
  )
  await assert.rejects(request('transcribe', Buffer.alloc(32000)), /422/)
  const first = await send(await hear('Please order a spicy meal for lunch'))
  assert(first.cart.total > 0 && !first.orders.length)
  const second = await send(await hear('make it two'))
  assert.equal(second.cart.items[0].quantity, 2)
  const shared = await client.callTool({ name: 'view_cart', arguments: {} })
  assert.deepEqual(shared.structuredContent, second.cart)
  const confirmed = await send(await hear('yes'))
  assert.equal(confirmed.orders.length, 1)
  const order_id = confirmed.orders[0].order_id
  const track = await client.callTool({
    name: 'track_order',
    arguments: { order_id },
  })
  assert.equal(track.structuredContent.order_id, order_id)
  const stream = await fetch(base + '/api/events', {
    headers,
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
  })
  const cancel = await client.callTool({
    name: 'cancel_order',
    arguments: { order_id },
  })
  assert.equal(cancel.structuredContent.status, 'CANCELLED')
  let buf = ''
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    buf += chunk
    if (buf.includes(order_id) && buf.includes('CANCELLED')) break
  }
  assert(buf.includes('CANCELLED'))
  console.log(
    'PASS: WAV → PCM → Whisper → chat → MCP → shared cart → confirmation → tracking → cancel → SSE',
  )
  console.log(
    'Peak local process memory (MiB)',
    Math.round(process.resourceUsage().maxRSS / 1024),
  )
} finally {
  controller.abort()
  await client.close()
  listener.closeAllConnections()
  listener.close()
}
