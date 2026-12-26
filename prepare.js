import { warm } from './speech.js'
import proto from 'onnx-proto'
import { readFileSync, writeFileSync } from 'node:fs'
// Download ahead of traffic. Keep only recognition outputs, enabling ONNX
// Runtime to fuse attention without retaining four 1500x1500 weight maps.
await warm()
for (const component of ['encoder_model', 'decoder_model_merged']) {
  const path =
    'node_modules/@huggingface/transformers/.cache/Xenova/whisper-tiny.en/onnx/' +
    component +
    '_quantized.onnx'
  const { ModelProto } = proto.onnx
  const model = ModelProto.decode(readFileSync(path))
  const positions = model.graph.initializer.find(
    (w) => w.name === 'embed_positions.weight',
  )
  if (positions) {
    positions.dims[0] = 500
    positions.rawData = positions.rawData.subarray(0, 500 * 384 * 4)
  }
  for (const v of [
    ...model.graph.valueInfo,
    ...model.graph.output,
    ...model.graph.input,
  ]) {
    for (const d of v.type?.tensorType?.shape?.dim || [])
      if (Number(d.dimValue) >= 500 && [800, 1500].includes(Number(d.dimValue)))
        d.dimValue = 500
  }
  model.graph.output = model.graph.output.filter(
    (o) => !o.name.includes('attentions'),
  )
  writeFileSync(path, ModelProto.encode(model).finish())
}

const config =
  'node_modules/@huggingface/transformers/.cache/Xenova/whisper-tiny.en/preprocessor_config.json'
writeFileSync(
  config,
  JSON.stringify({
    ...JSON.parse(readFileSync(config)),
    chunk_length: 10,
    n_samples: 160000,
    nb_max_frames: 1000,
  }),
)
