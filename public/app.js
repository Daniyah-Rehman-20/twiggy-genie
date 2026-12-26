import { getHint } from './assistant.js'
import { installVoice } from './voice.js'
const $ = (id) => document.getElementById(id)
const feed = $('feed'),
  form = $('settings')
let token = localStorage.token,
  p,
  mode,
  busy = false,
  previous = {}
const defaults = { city: 'Bengaluru', diet: 'veg', budget: 500, allergens: [] }
async function api(path, data, method = data ? 'POST' : 'GET', signal) {
  const res = await fetch('/api/' + path, {
    method,
    signal,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw Error((await res.json()).error)
  return ['events', 'chat'].includes(path) ? res : res.json()
}
async function events(response, receive) {
  let buffer = ''
  for await (const block of response.body.pipeThrough(
    new TextDecoderStream(),
  )) {
    buffer += block
    const parts = buffer.split('\n\n')
    buffer = parts.pop()
    for (const line of parts) receive(JSON.parse(line.slice(6)))
  }
}
function el(parent, text, cls = 'div', tag = 'div') {
  const x = document.createElement(tag)
  x.className = cls
  x.textContent = text
  parent.append(x)
  return x
}
function bubble(text, cls = 'bot') {
  $('welcome')?.remove()
  const x = el(feed, text, cls)
  feed.scrollTop = feed.scrollHeight
  return x
}
function render(s) {
  p = s.profile
  $('locationBtn').textContent = '⌖ ' + p.city
  $('account').textContent = localStorage.member ? 'Sign out' : 'Sign in'
  const b = $('basket'),
    prefs = $('prefs'),
    tracker = $('tracking')
  b.replaceChildren()
  prefs.replaceChildren()
  tracker.replaceChildren()
  for (const [label, value] of [
    [
      'Diet',
      {
        veg: 'Vegetarian',
        nonveg: 'Non-veg',
        jain: 'Jain',
        eggetarian: 'Eggetarian',
      }[p.diet],
    ],
    ['Allergens', p.allergens.join(', ') || 'None listed'],
    ['Budget', '₹' + p.budget],
  ]) {
    el(el(prefs, label, 'row'), value, '', 'b')
  }
  const c = s.cart
  $('badge').textContent = c.items.reduce((n, i) => n + i.quantity, 0)
  $('checkout').disabled = !c.total
  if (!c.total)
    b.innerHTML =
      '<div class="empty"><svg viewBox="0 0 60 60" stroke-width="2.4" stroke-linejoin="round"><path d="M7 24h46l-6 25H13zM4 20h52v6H4zM17 20L25 7m18 13L35 7M22 33v9m8-9v9m8-9v9"/></svg><b>Your cart is empty</b>Tell Genie what sounds good.</div>'
  for (const i of c.items) {
    el(b, i.restaurant, '', 'small')
    el(el(b, i.name, 'row'), '₹' + i.quantity * i.price, '', 'b')
    const controls = el(b, '', 'row')
    for (const [label, delta] of [
      ['−', -1],
      [i.quantity, 0],
      ['+', 1],
    ]) {
      const x = el(controls, label, '', delta ? 'button' : 'span')
      if (delta) x.onclick = () => editCart(i, delta)
    }
  }
  if (c.total)
    el(
      el(b, 'Total · ' + c.eta_minutes + ' min', 'row'),
      '₹' + c.total,
      '',
      'strong',
    )
  tracker.hidden = !s.orders.length
  if (s.orders.length) el(tracker, 'Recent orders', '', 'strong')
  for (const o of s.orders) {
    const text =
      o.items[0].restaurant +
      ' · ₹' +
      o.total +
      ' · ' +
      o.status.replaceAll('_', ' ')
    if (previous[o.order_id] && previous[o.order_id] !== o.status) bubble(text)
    previous[o.order_id] = o.status
    el(tracker, text, '', 'p')
    if (['PLACED', 'ACCEPTED'].includes(o.status))
      el(tracker, 'Cancel order', '', 'button').onclick = async () => {
        try {
          await api('cancel_order', { order_id: o.order_id })
          render(await api('state'))
        } catch (e) {
          bubble(e.message)
        }
      }
  }
}
async function editCart(i, delta) {
  if (busy) return
  try {
    await api('add_to_cart', {
      dish_id: i.id,
      quantity: i.quantity + delta,
      mode: 'set',
    })
    render(await api('state'))
    bubble('Cart updated. Review the new total before checkout.')
  } catch (e) {
    bubble(e.message)
  }
}
async function chat(text) {
  if (busy || !text.trim()) return
  busy = true
  $('send').disabled = true
  bubble(text, 'user')
  $('message').value = ''
  const trace = bubble('Checking…', 'trace'),
    calls = []
  let answer
  try {
    await events(
      await api('chat', { text, hint: await getHint(text) }),
      (x) => {
        if (x.tool) {
          calls.push(x.tool.replaceAll('_', ' '))
          trace.textContent = '↳ ' + calls.join(' → ')
          trace.title =
            'MCP · ' + x.ms + ' ms · ' + (x.ok ? 'complete' : 'failed')
        }
        if (x.chunk) {
          answer ??= bubble('')
          answer.textContent += x.chunk
          feed.scrollTop = feed.scrollHeight
        }
        if (x.state) render(x.state)
      },
    )
    if (answer) readReply(answer.textContent)
  } catch (e) {
    bubble(e.message)
  } finally {
    busy = false
    $('send').disabled = false
    $('message').focus()
  }
}
$('composer').onsubmit = (e) => {
  e.preventDefault()
  chat($('message').value)
}
for (const button of $('ideas').children)
  button.onclick = () => chat(button.textContent.replace(/^.*?\s+/u, '').trim())
$('checkout').onclick = () => chat('checkout')
$('reset').onclick = () => location.reload()
function openSettings(next) {
  mode = next
  const edit = mode === 'edit',
    login = mode === 'login'
  $('title').textContent = $('save').textContent = edit
    ? 'Save preferences'
    : login
      ? 'Sign in'
      : 'Create account'
  $('switch').textContent = edit
    ? ''
    : login
      ? 'Create a new account'
      : 'Already registered? Sign in'
  $('credentials').disabled = $('credentials').hidden = edit
  $('profile').disabled = $('profile').hidden = login
  $('error').textContent = ''
  for (const field of $('profile').elements) field.value = p?.[field.name] ?? ''
  if (!$('modal').open) $('modal').showModal()
}
$('close').onclick = () => $('modal').close()
$('edit').onclick = $('locationBtn').onclick = () => openSettings('edit')
$('switch').onclick = () => openSettings(mode === 'login' ? 'signup' : 'login')
function forget() {
  localStorage.removeItem('member')
  localStorage.removeItem('token')
  location.reload()
}
$('account').onclick = async () => {
  if (!localStorage.member) return openSettings('login')
  await api('logout', {})
  forget()
}
form.onsubmit = async (e) => {
  e.preventDefault()
  const data = Object.fromEntries(new FormData(form))
  if (mode !== 'login') {
    data.allergens = data.allergens
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
    for (const key of ['budget', 'lat', 'lng'])
      if (data[key]) data[key] = +data[key]
      else delete data[key]
  }
  try {
    if (mode === 'edit') {
      await api('profile', data, 'PUT')
      render(await api('state'))
      $('modal').close()
    } else {
      localStorage.token = (await api(mode, data)).token
      localStorage.member = '1'
      location.reload()
    }
  } catch (e) {
    $('error').textContent = e.message
  }
}
const readReply = installVoice({
  chat,
  headers: () => ({ Authorization: 'Bearer ' + token }),
  isBusy: () => busy || !p,
})
const hour = Number(
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(new Date()),
)
$('ideas').children[1].textContent =
  hour < 11
    ? '🥗 A light breakfast'
    : hour < 16
      ? '🥗 A light lunch'
      : '🥗 A light dinner'
async function connect() {
  try {
    if (!token)
      token = localStorage.token = (await api('eval/token', defaults)).token
    render(await api('state'))
    if (location.hash.startsWith('#join=')) await guestMenu()
    await events(await api('events'), render)
  } catch (e) {
    if (e.message === 'Sign in again') return forget()
    bubble('Connection interrupted. Reconnecting…')
  }
  setTimeout(connect, 4000)
}
connect()

$('share').onclick = async () => {
  try {
    const { invite } = await api('group/start', {})
    const panel = $('invite')
    panel.replaceChildren()
    el(
      panel,
      'Anyone with the link can add eligible dishes for 30 minutes. Only you can check out.',
      '',
      'p',
    )
    const link = el(panel, '', '', 'input')
    link.readOnly = true
    link.value = location.origin + '/#join=' + invite
    link.onclick = () => link.select()
    const copy = el(panel, 'Copy link', '', 'button')
    copy.onclick = async () => {
      link.select()
      try {
        await navigator.clipboard.writeText(link.value)
        copy.textContent = 'Copied'
      } catch {
        copy.textContent = 'Copy selected link'
      }
    }
  } catch (e) {
    bubble(e.message)
  }
}
$('endGroup').onclick = async () => {
  try {
    await api('group/close', {})
    $('invite').textContent = 'Invites closed.'
  } catch (e) {
    bubble(e.message)
  }
}
async function guestMenu(dish_id) {
  const panel = $('guest')
  panel.hidden = false
  panel.textContent = 'Loading group menu…'
  try {
    const result = await api('group/join', {
      invite: location.hash.slice(6),
      dish_id,
    })
    panel.replaceChildren()
    el(panel, 'Group order · ' + result.city, '', 'strong')
    el(panel, result.restaurant, '', 'p')
    if (result.added) el(panel, 'Added to the host’s cart.', '', 'b')
    el(
      panel,
      'Check your food preferences before adding. Only the host can place this order.',
      '',
      'p',
    )
    if (!result.dishes.length)
      el(panel, 'No eligible dishes fit the remaining budget.')
    for (const item of result.dishes)
      el(panel, '+ ' + item.name + ' · ₹' + item.price, '', 'button').onclick =
        () => guestMenu(item.id)
  } catch (e) {
    panel.textContent = e.message
  }
  el(panel, 'Refresh menu', '', 'button').onclick = () => guestMenu()
  panel.scrollIntoView({ block: 'nearest' })
}
