import { pipeline, env } from '/runtime/transformers.min.js'
import { classify } from './intent.js'
env.allowLocalModels = false
env.backends.onnx.wasm.numThreads = 1
env.backends.onnx.wasm.wasmPaths = location.origin + '/runtime/'
let assistant
self.onmessage = async ({ data }) => {
  try {
    assistant ??= await pipeline(
      'text-generation',
      'HuggingFaceTB/SmolLM2-135M-Instruct',
      { dtype: 'q4', device: 'wasm' },
    )
    postMessage(
      data
        ? await classify(assistant.model, assistant.tokenizer, data)
        : 'ready',
    )
  } catch {
    postMessage('failed')
  }
}
