const toggle = document.getElementById('ai')
let worker,
  ready = false
toggle.onclick = () => {
  if (worker) {
    worker.terminate()
    worker = null
    ready = false
    toggle.textContent = 'Enable local AI · 185 MB'
    return
  }
  toggle.textContent = 'Loading AI… tap to stop'
  worker = new Worker('/meal-worker.js', { type: 'module' })
  worker.onerror = () => {
    toggle.textContent = 'AI unavailable · reset'
  }
  worker.onmessage = ({ data }) => {
    ready = data === 'ready'
    toggle.textContent = ready
      ? 'Local AI on · disable'
      : 'AI unavailable · reset'
  }
  worker.postMessage('')
}
export function getHint(text) {
  if (
    !ready ||
    /^(yes|no|confirm|haan|cancel|checkout|track|clear|remove|make|swap)\b/i.test(
      text,
    )
  )
    return
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      worker?.terminate()
      worker = null
      ready = false
      toggle.textContent = 'Retry local AI'
      resolve()
    }, 10000)
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout)
      resolve(data)
    }
    worker.postMessage(text)
  })
}
