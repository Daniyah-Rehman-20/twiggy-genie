import assert from 'node:assert/strict'
const origin = process.env.TEST_URL
const credentials = {
  email: crypto.randomUUID() + '@example.org',
  password: crypto.randomUUID(),
}
let token
async function api(name, body) {
  const result = await fetch(origin + '/api/' + name, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!result.ok) throw Error('HTTP ' + result.status + ' ' + name)
  return result.json()
}
const health = await api('health')
assert.equal(health.storage, 'postgres')
token = (
  await api('signup', {
    ...credentials,
    address: 'Demo street',
    city: 'Bengaluru',
    diet: 'veg',
    allergens: ['peanut'],
    budget: 900,
  })
).token
await api('add_to_cart', { dish_id: 'D0001' })
const { confirmation_id } = await api('preview_order', {})
const order = await api('place_order', { confirmation_id })
await api('add_to_cart', { dish_id: 'D0001', quantity: 2 })
await api('logout', {})
console.log('Saved account, profile, order and two-item cart')
if (process.env.WAIT_VERSION) {
  let ready = false
  for (let tries = 0; tries < 120 && !ready; tries++) {
    await new Promise((r) => setTimeout(r, 8000))
    try {
      ready = (await api('health')).version === Number(process.env.WAIT_VERSION)
    } catch {}
  }
  assert(ready, 'Release timeout')
}
token = (await api('login', credentials)).token
const s = await api('state')
assert.equal(s.orders[0].order_id, order.order_id)
assert.equal(s.cart.total, 686)
assert.equal(s.profile.address, 'Demo street')
assert.deepEqual(s.profile.allergens, ['peanut'])
await api('logout', {})
console.log(
  'PASS: registered account, preferences, order history and cart after fresh login',
)
