import express from 'express'
import { createRequire } from 'node:module'
import { z } from 'zod'
const require = createRequire(import.meta.url)
let model,
  engine,
  active = false
export async function warm() {
  if (!model) {
    model = import('@huggingface/transformers')
      .then(({ pipeline }) =>
        pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
          dtype: 'q8',
          session_options: {
            intraOpNumThreads: 2,
            interOpNumThreads: 1,
            enableCpuMemArena: false,
            enableMemPattern: false,
          },
        }),
      )
      .catch((e) => {
        model = null
        throw e
      })
  }
  return model
}
export function speak(text) {
  if (!engine) {
    engine = require('mespeak')
    engine.loadConfig(require('mespeak/src/mespeak_config.json'))
    engine.loadVoice(require('mespeak/voices/en/en-us.json'))
  }
  return engine.speak(
    text
      .replace(/₹/g, ' rupees ')
      .replace(/×/g, ' times ')
      .replace(/[^\w .,?!]/g, ' '),
    { rawdata: 'buffer', speed: 150 },
  )
}
export function voiceRoutes(app) {
  app.post('/api/speak', (req, res) => {
    const text = z.string().trim().min(1).max(600).parse(req.body.text)
    res.type('audio/wav').send(speak(text))
  })
  app.post(
    '/api/transcribe',
    express.raw({ type: 'audio/pcm', limit: 320000 }),
    async (req, res) => {
      if (active)
        return res
          .status(429)
          .json({ error: 'Voice is busy. Try again in a few seconds.' })
      const b = req.body
      if (!Buffer.isBuffer(b) || b.length < 8000 || b.length % 2)
        return res.status(400).json({ error: 'Please record a longer phrase.' })
      const pcm = new Float32Array(b.length / 2)
      let power = 0
      for (let i = 0; i < pcm.length; i++) {
        pcm[i] = b.readInt16LE(i * 2) / 32768
        power += pcm[i] ** 2
      }
      if (Math.sqrt(power / pcm.length) < 0.002)
        return res
          .status(422)
          .json({
            error: 'No speech detected. Check your microphone and try again.',
          })
      active = true
      try {
        const transcribe = await warm()
        const result = await transcribe(pcm, {
          max_new_tokens: 80,
          do_sample: false,
        })
        const text = result.text.trim()
        if (!text || /^\[.*\]$/.test(text))
          return res
            .status(422)
            .json({
              error: 'I couldn’t hear a clear phrase. Please try again.',
            })
        res.json({ text })
      } catch (e) {
        console.error('Speech engine unavailable', e.name)
        res
          .status(503)
          .json({
            error:
              'Speech recognition is unavailable. Try again or type your request.',
          })
      } finally {
        active = false
        global.gc?.()
      }
    },
  )
}
