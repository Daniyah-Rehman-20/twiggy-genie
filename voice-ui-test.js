// Exercise the real capture handler and HTTP client without a physical device.
import assert from 'node:assert/strict'
import { installVoice } from './public/voice.js'
import { speak, warm } from './speech.js'
process.env.DB = ':memory:'
process.env.PORT = '0'
const { listener } = await import('./server.js')
if (!listener.listening) await new Promise((r) => listener.once('listening', r))
const base = 'http://127.0.0.1:' + listener.address().port
await warm()
speak('test')
const http = globalThis.fetch
globalThis.fetch = (url, opts) => http(new URL(url, base), opts)
const controls = {}
globalThis.document = {
  getElementById(id) {
    return (controls[id] ??= {
      setAttribute(k, v) {
        this[k] = v
      },
    })
  },
}
globalThis.window = {}
let samples,
  node,
  stopped = false,
  denied = false
function fixture(phrase) {
  const wav = speak(phrase)
  return Float32Array.from(
    { length: (wav.length - 44) / 2 },
    (_, i) => wav.readInt16LE(44 + i * 2) / 32768,
  )
}
globalThis.AudioContext = class {
  sampleRate = 22050
  audioWorklet = { addModule: async () => {} }
  resume() {}
  close() {}
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} }
  }
  async decodeAudioData() {
    return {
      duration: samples.length / 22050,
      sampleRate: 22050,
      getChannelData: () => samples,
    }
  }
}
globalThis.AudioWorkletNode = class {
  constructor() {
    node = this
  }
  port = {}
  connect() {}
  disconnect() {}
}
Object.defineProperty(navigator, 'mediaDevices', {
  value: {
    async getUserMedia() {
      if (denied) throw new DOMException('denied', 'NotAllowedError')
      return {
        getTracks: () => [
          {
            stop() {
              stopped = true
            },
          },
        ],
      }
    },
  },
})
try {
  const { token } = await (
    await fetch('/api/eval/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ city: 'Bengaluru', diet: 'veg' }),
    })
  ).json()
  const messages = []
  installVoice({
    chat: async (text) => messages.push(text),
    headers: () => ({ Authorization: 'Bearer ' + token }),
    isBusy: () => false,
  })
  const { mic, recording, voiceStatus } = controls
  denied = true
  await mic.onclick()
  assert.match(voiceStatus.textContent, /blocked/)
  denied = false
  samples = fixture('Please order a spicy meal for lunch')
  await mic.onclick()
  assert.equal(mic['aria-pressed'], 'true')
  for (let i = 0; i < samples.length; i += 128)
    node.port.onmessage({ data: samples.slice(i, i + 128) })
  await mic.onclick()
  assert(stopped)
  assert.match(messages[0], /spicy meal/i)
  samples = fixture('yes')
  recording.files = [
    { size: samples.byteLength, arrayBuffer: async () => samples.buffer },
  ]
  await recording.onchange()
  assert.match(controls.message.value, /yes/i)
  assert.equal(messages.length, 1)
  console.log(
    'PASS: permission error, simulated microphone capture, real transcription, upload review, no auto-confirm',
  )
} finally {
  listener.closeAllConnections()
  listener.close()
}
