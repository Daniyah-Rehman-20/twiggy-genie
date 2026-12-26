export async function classify(model, tokenizer, text) {
  const prompt =
    'Classify the meal.\nHot chili => spicy\nNo heat => mild\nSweet treat => dessert\nLow calorie => healthy\nAnything => unknown\n' +
    text.slice(0, 180) +
    ' =>'
  const inputs = tokenizer(prompt)
  const { logits } = await model(inputs)
  const end = logits.data.length - logits.dims.at(-1)
  const ranked = ['spicy', 'mild', 'dessert', 'healthy', 'unknown']
    .map((label, i) => {
      const token = tokenizer.encode(' ' + label, {
        add_special_tokens: false,
      })[0]
      return { label, score: logits.data[end + token] }
    })
    .sort((a, b) => b.score - a.score)
  return ranked[0].score - ranked[1].score > 0.25 ? ranked[0].label : 'unknown'
}
