// Capture one explicit turn at a time. Never listen while playing a reply.
export function installVoice({ chat, headers, isBusy }) {
  const $ = (id) => document.getElementById(id)
  const mic = $('mic'),
    speaker = $('speaker'),
    status = $('voiceStatus'),
    file = $('recording')
  let output = true,
    recording = false,
    waiting = false,
    stop,
    player,
    playId = 0
  function say(text) {
    status.textContent = text
  }
  function cancel() {
    playId++
    player?.pause()
    window.speechSynthesis?.cancel()
  }
  speaker.onclick = () => {
    output = !output
    speaker.textContent = output ? 'Sound on' : 'Sound off'
    if (!output) cancel()
  }
  async function read(text) {
    cancel()
    if (!output || recording) return
    const id = playId
    async function fallback() {
      if (playId !== id) return
      try {
        const r = await fetch('/api/speak', {
          method: 'POST',
          headers: { ...headers(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 600) }),
        })
        if (!r.ok) throw Error()
        const url = URL.createObjectURL(await r.blob())
        if (id !== playId) {
          URL.revokeObjectURL(url)
          return
        }
        player = new Audio(url)
        player.onended = () => URL.revokeObjectURL(url)
        await player.play()
      } catch {
        say('Audio was blocked. Tap Replay to hear this reply.')
      }
    }
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance)
      return fallback()
    const utterance = new SpeechSynthesisUtterance(
      text.replace(/₹/g, ' rupees '),
    )
    utterance.lang = 'en-IN'
    let started = false
    const timeout = setTimeout(() => {
      if (!started && playId === id) {
        utterance.onerror = null
        speechSynthesis.cancel()
        fallback()
      }
    }, 2200)
    utterance.onstart = () => {
      started = true
      clearTimeout(timeout)
    }
    utterance.onerror = () => {
      clearTimeout(timeout)
      fallback()
    }
    try {
      speechSynthesis.resume()
      speechSynthesis.speak(utterance)
    } catch {
      clearTimeout(timeout)
      fallback()
    }
  }
  let last
  $('replay').onclick = () => {
    if (!recording && last) {
      if (!output) speaker.click()
      read(last)
    }
  }
  async function submit(samples, rate, uploaded = false) {
    waiting = true
    try {
      say('Transcribing…')
      const length = Math.min(
        160000,
        Math.floor((samples.length * 16000) / rate),
      )
      const pcm = new Int16Array(length)
      for (let i = 0; i < length; i++) {
        const start = Math.floor((i * rate) / 16000),
          end = Math.max(start + 1, Math.floor(((i + 1) * rate) / 16000))
        let sum = 0
        for (let j = start; j < end; j++) sum += samples[j]
        pcm[i] = Math.max(-1, Math.min(1, sum / (end - start))) * 32767
      }
      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { ...headers(), 'Content-Type': 'audio/pcm' },
        body: pcm.buffer,
        signal: AbortSignal.timeout(60000),
      })
      const result = await res.json()
      if (!res.ok) throw Error(result.error)
      if (
        uploaded ||
        /^(yes|confirm|haan|ha)\b|cancel|clear|remove/i.test(result.text) ||
        isBusy()
      ) {
        $('message').value = result.text
        say('Review the transcript and press Send.')
        return
      }
      say('Heard “' + result.text + '”')
      await chat(result.text)
    } catch (e) {
      say(e.message || 'Could not transcribe. Try a shorter phrase.')
    } finally {
      waiting = false
    }
  }
  mic.onclick = async () => {
    if (recording) return stop?.()
    if (waiting || isBusy()) return say('Please wait for the current reply.')
    cancel()
    let stream, context, timer
    waiting = true
    try {
      say('Allow microphone access to start.')
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error('Use HTTPS in Chrome or Edge, or upload a recording.')
      context = new AudioContext()
      await context.resume()
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1,
        },
      })
      const source = context.createMediaStreamSource(stream)
      await context.audioWorklet.addModule('/capture.js')
      const node = new AudioWorkletNode(context, 'capture')
      const chunks = []
      let frames = 0,
        lastVoice = 0
      const rate = context.sampleRate
      stop = async () => {
        if (!recording) return
        recording = false
        waiting = true
        clearTimeout(timer)
        mic.setAttribute('aria-pressed', 'false')
        stream.getTracks().forEach((t) => t.stop())
        source.disconnect()
        node.disconnect()
        await context.close()
        const samples = new Float32Array(frames)
        let offset = 0
        for (const chunk of chunks) {
          samples.set(chunk, offset)
          offset += chunk.length
        }
        if (!lastVoice) {
          waiting = false
          say('No speech detected. Check your input device or upload audio.')
          return
        }
        await submit(samples, rate)
      }
      node.port.onmessage = ({ data }) => {
        if (!recording) return
        chunks.push(data)
        frames += data.length
        if (data.some((v) => Math.abs(v) > 0.028)) lastVoice = frames
        if (lastVoice && frames - lastVoice > rate * 1.45) stop()
      }
      source.connect(node)
      node.connect(context.destination)
      recording = true
      waiting = false
      mic.setAttribute('aria-pressed', 'true')
      say('Listening… Pause or tap the mic to finish.')
      timer = setTimeout(stop, 9800)
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop())
      context?.close()
      waiting = false
      say(
        e.name === 'NotAllowedError'
          ? 'Microphone blocked. Allow it in site settings or upload a recording.'
          : e.name === 'NotFoundError'
            ? 'No microphone found. Upload a recording instead.'
            : e.message,
      )
    }
  }
  file.onchange = async () => {
    const f = file.files[0]
    file.value = ''
    if (!f || waiting || recording || isBusy()) return
    if (f.size > 4000000) return say('Choose a recording under 4 MB.')
    cancel()
    waiting = true
    const context = new AudioContext()
    try {
      const audio = await context.decodeAudioData(await f.arrayBuffer())
      if (audio.duration > 10)
        return say('Choose a clip up to 10 seconds long.')
      await submit(audio.getChannelData(0), audio.sampleRate, true)
    } catch {
      say('Unable to read audio. Try a WAV recording.')
    } finally {
      waiting = false
      context.close()
    }
  }
  return (text) => {
    last = text
    $('replay').hidden = false
    read(text)
  }
}
