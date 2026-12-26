import { stores, normalize } from './commerce.js'
import dishes from './data/dishes.json' with { type: 'json' }
const words = [
  ...new Set(dishes.flatMap((d) => d.name.toLowerCase().split(/[^a-z]+/))),
].filter(
  (w) =>
    w.length > 2 &&
    !['veg', 'regular', 'special', 'large', 'combo'].includes(w),
)
const cuisines = [...new Set(stores.map((r) => r.cuisine))]
const numbers = { one: 1, two: 2, three: 3, four: 4, five: 5, do: 2, ek: 1 }
export async function respond(u, input, call, hint) {
  let t = input
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/\b(?:dosas|dosa's|dossa|dosha)\b/g, 'dosa')
    .replace(/\b(?:panneer|panir|pioneer)\b/g, 'paneer')
    .replace(/\b(?:biryani[s]?|biriyani|briyani)\b/g, 'biryani')
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine) hundred\b/g,
      (_, w) =>
        String(
          ('one two three four five six seven eight nine'
            .split(' ')
            .indexOf(w) +
            1) *
            100,
        ),
    )
    .replace(/\bthirty minutes\b/g, '30 minutes')
    .replace(/^make (it|that) (to|too)$/, 'make it two')
    .replace('teekha', 'spicy')
    .replace('tikha', 'spicy')
    .replace('meetha', 'dessert')
    .replace(/\b(tez|teekhi|tikhi|masaledar|fiery|with a kick)\b/g, 'spicy')
    .replace(/\b(kam mirch|halka|halka sa|not too spicy)\b/g, 'mild')
    .replace(/\b(bina|mat daalna)\s+/g, 'without ')
    .replace(/(\d+)\s*(?:rupees|rs|rupaye)?\s*(?:se kam|ke andar)/g, 'under $1')
    .replace(/^(?:isko |ise )?(?:do kar do|double kar do)$/, 'make it two')
    .replace(
      /^(?:haan ji|haan kar do|yes go ahead|yes place (?:the )?order)$/,
      'yes',
    )
    .replace(/^(?:nahi chahiye|rehne do)$/, 'no')
    .replace(/^(?:double it|make it a pair)$/, 'make it two')
    .replace(/\b(sugary treat|sweet tooth|something sweet)\b/g, 'dessert')
    .replace(/\b(low calorie|nutritious)\b/g, 'healthy')
  const cart = await call('view_cart'),
    last = cart.items.at(-1)
  async function review() {
    const v = await call('preview_order')
    u.ask = { id: v.confirmation_id, again: false }
    return (
      v.items
        .map((i) => i.quantity + ' × ' + i.name + ' · ₹' + i.price * i.quantity)
        .join('\n') +
      '\nFrom ' +
      v.items[0].restaurant +
      ' to ' +
      v.address +
      ' · ' +
      v.eta_minutes +
      ' min\nTotal ₹' +
      v.total +
      '. Place this order? Reply “yes” to confirm.'
    )
  }
  const suggestion = u.suggestion
  u.suggestion = null
  if (
    suggestion &&
    suggestion.expires > Date.now() &&
    /^(yes|haan|yes please)$/.test(t)
  ) {
    t = 'show ' + suggestion.hint + ' options ' + suggestion.constraints
  }
  const choice = u.choice
  u.choice = null
  if (choice && choice.expires > Date.now()) {
    const pick =
      /^(?:option |number |the )?(1|2|3|one|two|three|first|second|third)(?: one)?$/.exec(
        t,
      )?.[1]
    if (pick) {
      const i =
        Number(pick) ||
        numbers[pick] ||
        ['', 'first', 'second', 'third'].indexOf(pick)
      const selected = choice.ids[i - 1]
      if (!selected) {
        u.choice = choice
        return 'Which of the listed options would you like?'
      }
      if (choice.cap < u.p.budget) u.cap = choice.cap
      u.meal = choice.meal
      await call('add_to_cart', {
        dish_id: selected,
        quantity: choice.quantity,
      })
      return review()
    }
  }
  if (/^(yes|yes please|haan|ha|confirm|yes confirm)$/.test(t)) {
    if (
      !u.ask ||
      u.ask.id !== u.pending?.confirmation_id ||
      u.pending.expires_at <= Date.now()
    )
      return last ? review() : 'What would you like to order?'
    if (u.pending.requires_extra_confirmation && !u.ask.again) {
      u.ask.again = true
      return (
        '₹' +
        cart.total +
        ' is above ₹2,000. Please say “yes” again to approve this amount.'
      )
    }
    const o = await call('place_order', {
      confirmation_id: u.ask.id,
      extra_confirmed: u.ask.again,
    })
    return 'Order placed for ₹' + o.total + '. I’ll post updates here.'
  }
  u.ask = null
  if (/^(?:show |what is |what's )?(?:my )?(?:cart|basket)$/.test(t))
    return last ? review() : 'Your cart is empty. What would you like?'
  if (/^(?:one more|add another|ek aur|another one)$/.test(t)) {
    if (!last) return 'Which dish would you like?'
    await call('add_to_cart', { dish_id: last.id })
    return review()
  }
  if (/^(no|nope|nahi|stop)$/.test(t)) {
    u.pending = null
    return 'Checkout stopped. Your cart is unchanged.'
  }
  if (/\b(track|status|where is)\b/.test(t))
    return (
      'Latest order · ' +
      (await call('track_order')).status.replaceAll('_', ' ')
    )
  if (/cancel.*order/.test(t)) {
    await call('cancel_order', {
      order_id: (await call('track_order')).order_id,
    })
    return 'Order cancelled.'
  }
  if (/^(checkout|check out|preview|order|place order|view cart|cart)$/.test(t))
    return last ? review() : 'What should I add first?'
  if (/clear cart|empty cart/.test(t)) {
    for (const i of cart.items)
      await call('add_to_cart', { dish_id: i.id, quantity: 0 })
    return 'Cart cleared.'
  }
  if (/usual|reorder|repeat my/.test(t)) {
    const o = u.orders.find((o) => o.status !== 'CANCELLED')
    if (!o || last)
      return last
        ? 'Clear your cart before reordering? Type “clear cart” to start fresh.'
        : 'What would you like for your first order?'
    for (const i of o.items)
      await call('add_to_cart', { dish_id: i.id, quantity: i.quantity })
    return review()
  }
  const browse =
    /\b(show|list|choices|options|suggestions|recommendations|dikhao|menu)\b/.test(
      t,
    )
  const tokens = t.split(/[^a-z0-9]+/)
  const target =
    cart.items.find((i) =>
      words.some(
        (w) =>
          tokens.includes(w) && i.name.toLowerCase().split(' ').includes(w),
      ),
    ) || last
  const count = t.match(
    /\b(?:make (?:it|that)|for|order|add|get me|set to)\s+(\d+|one|two|three|four|five)\b|^(\d+|one|two|three|four|five|do|ek)\b/,
  )
  const amount = count?.[1] || count?.[2]
  const quantity = numbers[amount] || Number(amount) || 1
  if (/make (it|that)|^set to|^remove\b/.test(t) && !/less spicy/.test(t)) {
    if (!target || (!amount && !t.startsWith('remove')))
      return 'Which dish and quantity did you mean?'
    const next = await call('add_to_cart', {
      dish_id: target.id,
      quantity: t.startsWith('remove') ? 0 : quantity,
      mode: 'set',
    })
    return next.total ? review() : 'Your cart is empty.'
  }
  const swap = /swap|replace|less spicy|milder/.test(t)
  if (swap && !target) return 'Which dish would you like to change?'
  const n = swap && !amount ? target.quantity : quantity
  const limit = Number(
    t.match(
      /(?:under|below|within|budget(?: of)?|up to|max)\s*(?:rs\.?|₹)?\s*(\d+)/,
    )?.[1] ||
      t.match(/(\d+)\s*(?:ke andar|se kam)/)?.[1] ||
      u.p.budget,
  )
  const cap = Math.min(limit, u.p.budget, u.cap ?? Infinity)
  const available =
    cap - cart.total + (swap ? target.quantity * target.price : 0)
  const filter = { max_price: Math.max(0, Math.floor(available / n)) }
  const eta = t.match(/(\d+)\s*min/)
  if (eta) filter.max_eta = +eta[1]
  if (/less spicy|milder/.test(t)) filter.max_spice = target.spice_level - 1
  else if (/mild|not spicy|low spice/.test(t)) filter.max_spice = 2
  else if (/spicy/.test(t)) filter.min_spice = 4
  if (/jain/.test(t)) filter.diet = 'jain'
  else if (/\bveg(etarian)?\b/.test(t) && !/non[ -]?veg/.test(t))
    filter.diet = 'veg'
  const exclusions = [
    ...t.matchAll(
      /(?:no |without |allergic to |avoid )?(tree[ _-]nuts?|nuts?|peanuts?|soy|dairy|milk|gluten|eggs?|shellfish)(?:[ -]free)?\b/g,
    ),
  ]
    .filter((m) => m[0] !== m[1])
    .map((m) => normalize(m[1]))
  filter.exclude_allergens = [
    ...new Set([...(u.meal?.exclude_allergens || []), ...exclusions]),
  ]
  if (u.meal?.diet && filter.diet !== 'jain') filter.diet = u.meal.diet
  if (u.meal?.max_eta)
    filter.max_eta = Math.min(filter.max_eta ?? Infinity, u.meal.max_eta)
  const source = stores.find(
    (r) =>
      (' ' + t + ' ').includes(' ' + r.name.toLowerCase() + ' ') ||
      t.includes(r.name.toLowerCase() + ','),
  )
  if (!source && /\bfrom .+ \d+\b/.test(t))
    return 'I can’t find that restaurant. Which other kitchen should I try?'
  const cuisine =
    cuisines.find((c) => t.includes(c.toLowerCase()) && c !== 'Biryani') ||
    (/dessert|sweet/.test(t) ? 'Desserts' : null)
  if (cuisine) filter.cuisine = cuisine
  const search = swap
    ? t.split(/ with | for | to /)[1] || ''
    : source
      ? t.replace(source.name.toLowerCase(), '')
      : t
  const terms = words.filter(
    (w) => search.split(/[^a-z]+/).includes(w) && !exclusions.includes(w),
  )
  if (
    !terms.length &&
    !source &&
    !cuisine &&
    !swap &&
    !browse &&
    !/meal|lunch|dinner|breakfast|food|spicy|mild|light|healthy|suggest|recommend|khana|under|jain/.test(
      t,
    )
  ) {
    if (
      ['spicy', 'healthy', 'mild', 'dessert'].includes(hint) &&
      !/^something nice$/.test(t)
    ) {
      u.suggestion = {
        hint,
        expires: Date.now() + 300000,
        constraints:
          exclusions.map((a) => 'without ' + a).join(' ') +
          (filter.max_eta ? ' ' + filter.max_eta + ' minutes' : '') +
          (filter.diet ? ' ' + filter.diet : ''),
      }
      return (
        'Would you like ' +
        (hint === 'dessert' ? 'a dessert' : 'a ' + hint + ' meal') +
        '? Say “show ' +
        hint +
        ' options” to see choices.'
      )
    }
    return 'What are you craving — something spicy, a light meal or dessert?'
  }
  if (terms.length) filter.query = terms[0]
  const matches = (await call('search_restaurants', filter)).restaurants
  const candidates = matches
    .filter(
      (r) =>
        (!source || source.id === r.id) &&
        (!last ||
          (swap && cart.items.length === 1) ||
          last.restaurant_id === r.id),
    )
    .flatMap((r) => r.dishes)
    .filter(
      (d) =>
        terms.every((w) => d.name.toLowerCase().includes(w)) &&
        (!swap || d.id !== target.id) &&
        (!/non[ -]?veg/.test(t) || d.veg_type === 'nonveg'),
    )
  const score = (d) =>
    d.rating -
    d.eta_minutes / 100 +
    (/light|breakfast/.test(t) && /idli|upma|salad|sprout|khichdi/i.test(d.name)
      ? 3
      : 0)
  const best = candidates.sort((a, b) =>
    /cheapest|sasta/.test(t)
      ? a.price - b.price
      : /fastest|jaldi/.test(t)
        ? a.eta_minutes - b.eta_minutes
        : score(b) - score(a),
  )[0]
  function offer(list, heading) {
    const unique = new Map()
    for (const d of list) {
      const key = d.name.split(' (')[0]
      if (!unique.has(key)) unique.set(key, d)
      if (unique.size === 3) break
    }
    const opts = [...unique.values()]
    u.choice = {
      meal: {
        diet: filter.diet,
        exclude_allergens: filter.exclude_allergens,
        max_eta: filter.max_eta,
      },
      ids: opts.map((i) => i.id),
      cap,
      quantity: n,
      expires: Date.now() + 300000,
    }
    return (
      heading +
      '\n' +
      opts
        .map(
          (d, i) =>
            i +
            1 +
            '. ' +
            n +
            ' × ' +
            d.name +
            ' · ₹' +
            d.price * n +
            ' · ' +
            d.eta_minutes +
            ' min',
        )
        .join('\n') +
      '\nWhich option would you like? Reply with its number.'
    )
  }
  if (!best && !swap && !source && (terms.length || cuisine)) {
    const { query, cuisine: preferred, ...other } = filter
    const alternatives = (await call('search_restaurants', other)).restaurants
      .filter((r) => !last || last.restaurant_id === r.id)
      .flatMap((r) => r.dishes)
      .sort((a, b) => score(b) - score(a))
    if (alternatives.length)
      return offer(
        alternatives,
        'No matching dish is available in ' +
          u.p.city +
          ' within these limits. Other eligible choices:',
      )
  }
  if (best && browse && !swap)
    return offer(candidates, 'Here are your options in ' + u.p.city + '.')
  if (!best)
    return (
      (n > 1
        ? 'For ' +
          n +
          ' portions, I can spend ₹' +
          Math.max(0, filter.max_price) +
          ' each. '
        : '') +
      'No matching dish fits your city, cart, budget and food restrictions. ' +
      (n > 1 ? 'Orders above ₹2,000 need a second yes. ' : '') +
      'Would you like to try a different dish?'
    )
  if (cap < u.p.budget) u.cap = cap
  u.meal = {
    diet: filter.diet,
    exclude_allergens: filter.exclude_allergens,
    max_eta: filter.max_eta,
  }
  await call('add_to_cart', {
    dish_id: best.id,
    quantity: n,
    ...(swap ? { replace_dish_id: target.id } : {}),
  })
  return review()
}
