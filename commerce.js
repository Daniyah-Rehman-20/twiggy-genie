import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import restaurants from './data/restaurants.json' with { type: 'json' }
import dishes from './data/dishes.json' with { type: 'json' }

export const cities = {
  Bengaluru: [12.972, 77.595],
  Mumbai: [19.076, 72.878],
  Delhi: [28.614, 77.209],
  Hyderabad: [17.385, 78.487],
  Chennai: [13.083, 80.271],
  Pune: [18.52, 73.857],
}
const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg'])
const foodList = z.array(z.string().trim().min(1).max(40)).max(30)
const money = z.number().int().nonnegative()
export const profile = z
  .object({
    city: z.enum(Object.keys(cities)),
    diet,
    allergens: foodList.default([]),
    budget: money.max(1000000).default(500),
    address: z.string().max(300).default(''),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine((p) => (p.lat == null) === (p.lng == null), 'Supply both coordinates')
export const stores = restaurants.map(({ description, ...r }) => r)
const shop = (id) => stores.find((r) => r.id === id)
const dish = (id) => dishes.find((d) => d.id === id)
export function requireThat(ok, msg) {
  if (!ok) throw Error(msg)
}
export function normalize(s) {
  const a = s.trim().toLowerCase().replace(/[- ]/g, '_').replace(/s$/, '')
  return (
    {
      groundnut: 'peanut',
      milk: 'dairy',
      soya: 'soy',
      wheat: 'gluten',
      treenut: 'tree_nut',
      shrimp: 'shellfish',
    }[a] || a
  )
}
function allowed(d, p) {
  const allergens = d.allergens.map(normalize)
  return (
    (p.diet === 'nonveg' ||
      (p.diet === 'jain'
        ? d.jain_friendly && d.veg_type === 'veg'
        : p.diet === 'eggetarian'
          ? d.veg_type !== 'nonveg'
          : d.veg_type === 'veg')) &&
    !p.allergens.some((s) =>
      normalize(s) === 'nut'
        ? allergens.some((a) => a.includes('nut'))
        : allergens.includes(normalize(s)),
    )
  )
}
function travel(r, p) {
  const [lat, lng] = p.lat == null ? cities[p.city] : [p.lat, p.lng]
  const km =
    111.2 *
    Math.hypot(lat - r.lat, (lng - r.lng) * Math.cos((lat * Math.PI) / 180))
  return Math.ceil(km * 2)
}
const rating = z.number().min(0).max(5),
  str = z.string(),
  id = str.min(1).max(80)
const restaurant = z.object({
  id,
  name: str,
  city: str,
  cuisine: str,
  lat: z.number(),
  lng: z.number(),
  rating,
  open_hours: str,
  is_open: z.boolean(),
  price_band: money,
})
const item = z.object({
  id,
  name: str,
  restaurant_id: id,
  price: money,
  prep_minutes: money,
  eta_minutes: money,
  rating,
  veg_type: str,
  jain_friendly: z.boolean(),
  spice_level: money,
  allergens: foodList,
})
const cart = z.object({
  items: z.array(item.extend({ quantity: money, restaurant: str })),
  total: money,
  eta_minutes: money,
})
const order = cart.extend({
  order_id: id,
  status: z.enum([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]),
  created_at: money,
  address: str,
})
const preview = cart.extend({
  confirmation_id: id,
  expires_at: money,
  requires_extra_confirmation: z.boolean(),
  address: str,
})
const filters = {
  query: str.max(100).optional(),
  cuisine: str.optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: foodList.optional(),
  max_price: money.optional(),
  min_rating: rating.optional(),
  max_eta: money.optional(),
  min_spice: rating.optional(),
  max_spice: rating.optional(),
}
const qty = z.number().int().min(0).max(100)
export const specs = {
  search_restaurants: [
    'Open local restaurants with eligible dishes. query matches dish or restaurant. min_rating applies to restaurant, max_eta in minutes.',
    filters,
    z.object({
      restaurants: z.array(
        restaurant.extend({
          dishes: z.array(item),
          eta_minutes: money,
          min_price: money,
        }),
      ),
    }),
  ],
  get_menu: [
    'Profile-safe dishes. min_rating applies to dish.',
    { restaurant_id: id, ...filters },
    z.object({ restaurant, dishes: z.array(item) }),
  ],
  add_to_cart: [
    'Increment quantity (default 1), set absolute quantity, or atomically replace replace_dish_id. Zero removes. One restaurant per cart.',
    {
      dish_id: id,
      quantity: qty.optional(),
      mode: z.enum(['add', 'set']).optional(),
      replace_dish_id: id.optional(),
      restaurant_id: id.optional(),
    },
    cart,
  ],
  view_cart: ['Current cart with total in INR.', {}, cart],
  preview_order: [
    'Show this summary and ask for explicit yes. Valid for 5 minutes.',
    {},
    preview,
  ],
  place_order: [
    'Only after yes. Above ₹2000 ask a second time before setting extra_confirmed.',
    { confirmation_id: id, extra_confirmed: z.boolean().optional() },
    order,
  ],
  track_order: [
    'Get order by ID or latest order.',
    { order_id: id.optional() },
    order,
  ],
  cancel_order: ['Cancel before preparation.', { order_id: id }, order],
}
export function status(o) {
  return o.status === 'CANCELLED'
    ? 'CANCELLED'
    : order.shape.status.options[
        Math.min(4, Math.floor((Date.now() - o.created_at) / 15000))
      ]
}
function detail(d, p) {
  return {
    ...d,
    eta_minutes: d.prep_minutes + travel(shop(d.restaurant_id), p),
  }
}
export function summary(u) {
  const items = Object.entries(u.cart).map(([k, quantity]) => {
    const d = dish(k),
      r = shop(d.restaurant_id)
    requireThat(
      r.is_open && r.city === u.p.city && allowed(d, u.p),
      'Closed, outside city or profile conflict',
    )
    return { ...detail(d, u.p), quantity, restaurant: r.name }
  })
  return {
    items,
    total: items.reduce((s, d) => s + d.quantity * d.price, 0),
    eta_minutes: Math.max(0, ...items.map((d) => d.eta_minutes)),
  }
}
export function execute(u, name, args = {}) {
  requireThat(Object.hasOwn(specs, name), 'Unknown tool')
  const a = z.strictObject(specs[name][1]).parse(args),
    p = u.p
  const local = (r) =>
    r.city === p.city &&
    (!a.cuisine || r.cuisine.toLowerCase().includes(a.cuisine.toLowerCase()))
  function menu(r) {
    const q = a.query?.toLowerCase() || ''
    return dishes
      .filter(
        (d) =>
          d.restaurant_id === r.id &&
          allowed(d, p) &&
          allowed(d, {
            diet: a.diet || 'nonveg',
            allergens: a.exclude_allergens || [],
          }) &&
          (a.veg == null || a.veg === (d.veg_type === 'veg')) &&
          (r.name.toLowerCase().includes(q) ||
            d.name.toLowerCase().includes(q)) &&
          d.price <= Math.min(p.budget, a.max_price ?? Infinity) &&
          d.spice_level >= (a.min_spice ?? 0) &&
          d.spice_level <= (a.max_spice ?? 5) &&
          (name !== 'get_menu' || d.rating >= (a.min_rating ?? 0)),
      )
      .map((d) => detail(d, p))
      .filter((d) => d.eta_minutes <= (a.max_eta ?? Infinity))
  }
  if (name === 'search_restaurants') {
    return {
      restaurants: stores
        .filter((r) => local(r) && r.is_open && r.rating >= (a.min_rating ?? 0))
        .flatMap((r) => {
          const ds = menu(r)
          return ds.length
            ? [
                {
                  ...r,
                  dishes: ds,
                  min_price: Math.min(...ds.map((d) => d.price)),
                  eta_minutes: Math.min(...ds.map((d) => d.eta_minutes)),
                },
              ]
            : []
        }),
    }
  }
  if (name === 'get_menu') {
    const r = shop(a.restaurant_id)
    requireThat(r && local(r), 'Restaurant unavailable in selection')
    return { restaurant: r, dishes: menu(r) }
  }
  if (name === 'add_to_cart') {
    const d = dish(a.dish_id),
      n = a.quantity ?? 1,
      c = { ...u.cart }
    requireThat(
      d && (!a.restaurant_id || a.restaurant_id === d.restaurant_id),
      'Invalid dish or restaurant',
    )
    if (a.replace_dish_id) {
      requireThat(Object.hasOwn(c, a.replace_dish_id), 'Missing original item')
      delete c[a.replace_dish_id]
    }
    if (!n) delete c[d.id]
    else c[d.id] = qty.parse(n + (a.mode === 'set' ? 0 : c[d.id] || 0))
    const next = summary({ ...u, cart: c })
    requireThat(
      new Set(next.items.map((i) => i.restaurant_id)).size <= 1,
      'Choose one restaurant per order',
    )
    const ceiling = Math.min(p.budget, u.cap ?? Infinity)
    requireThat(
      next.total <= ceiling,
      'Cart would exceed ₹' +
        ceiling +
        '. Clear the cart to reset a meal limit.',
    )
    if (!next.total) {
      u.cap = null
      u.meal = null
      u.group = null
    }
    u.choice = null
    u.cart = c
    u.pending = u.ask = null
    return next
  }
  if (name === 'view_cart') return summary(u)
  if (name === 'preview_order' || name === 'place_order') {
    const s = summary(u),
      address = p.address || p.city
    requireThat(s.total > 0 && s.total <= p.budget, 'Cart empty or over budget')
    if (name === 'preview_order') {
      u.ask = null
      return (u.pending = {
        ...s,
        address,
        confirmation_id: randomUUID(),
        expires_at: Date.now() + 300000,
        requires_extra_confirmation: s.total > 2000,
      })
    }
    const v = u.pending
    requireThat(
      v &&
        v.confirmation_id === a.confirmation_id &&
        v.expires_at > Date.now() &&
        v.total === s.total &&
        JSON.stringify(v.items) === JSON.stringify(s.items),
      'Preview again. Confirmation invalid or expired',
    )
    requireThat(
      s.total <= 2000 || a.extra_confirmed === true,
      'Ask again above ₹2,000',
    )
    const o = {
      ...s,
      address,
      order_id: randomUUID(),
      created_at: Date.now(),
      status: 'PLACED',
    }
    u.orders.unshift(o)
    u.meal = u.group = u.choice = null
    u.cart = {}
    u.cap = null
    u.ask = u.pending = null
    return o
  }
  const o = a.order_id
    ? u.orders.find((x) => x.order_id === a.order_id)
    : u.orders[0]
  requireThat(o, 'Order not found')
  if (name === 'cancel_order') {
    requireThat(
      ['PLACED', 'ACCEPTED'].includes(status(o)),
      'Cancellation window closed',
    )
    o.status = 'CANCELLED'
  }
  return { ...o, status: status(o) }
}
