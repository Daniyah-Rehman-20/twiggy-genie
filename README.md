# Twiggy Genie

[Open Genie](https://twiggy-genie-dr20.onrender.com) · [Architecture and walkthrough](ARCHITECTURE.md) · [Dataset notes](data/README.md)

Order simulated meals from 120 restaurants in six cities. The web agent and authenticated MCP clients share the same eight commerce tools and the same 3,000 dishes. No payment, physical delivery or model key is involved.

[High-level design](HLD.md) · [Low-level design](LLD.md) · [Generation and reproduction](generator.md)

[Final submission summary](FINAL_SUMMARY.md) · [Environment template](.env.example)

## Test logins

Open the live app in Incognito for a fresh guest. To test a registered account, run these commands in PowerShell from the project root with Node 24. Each reviewer gets a unique email and password. The script verifies sign-in and revokes its test sessions before printing the login locally. Keep the printed details private.

~~~powershell
$env:TEST_URL = 'https://twiggy-genie-dr20.onrender.com'
node demo-login.js
Remove-Item Env:TEST_URL
~~~

Choose Sign in and enter the generated credentials. For a local account run node demo-login.js with TEST_URL unset while the local server is running.

## Feature status

| Requirement | Implementation and verification |
| --- | --- |
| M1 | Account, profile and user isolation tested. PostgreSQL retained an account, cart and order through a redeploy. |
| M2 | Catalogue filters, ETA, cart and simulated delivery implemented. Closed kitchens and cancellation tested. |
| M3 | Eight authenticated tools discovered with the official SDK against the live endpoint. |
| M4 | Multi-turn changes, numbered choices, clarification, preview and confirmation tested. Free-form coverage remains limited. |
| M5 | Diet, tagged allergens, budget, description filtering and confirmation tests passed. |
| M6 | 35 of 40 supplied cases passed. Metrics and failures are below. |
| Extras | Streaming, SSE, reorder, group links, time-based suggestions and limited Hinglish. Synthetic voice tests passed. Physical microphone and speaker playback remain unverified. |

## Try it

Start with a Bengaluru vegetarian guest. Edit the city, address, coordinates, allergies and budget under Food preferences. Sign in → Create a new account creates a separate profile. Guest carts don't migrate. Use demo details only. The free Render instance may take time to wake up and uses managed PostgreSQL.

- Try “something spicy under 300”, “make it two”, then “yes”. If a change exceeds the meal limit, the old cart remains. Type “clear cart” to reset.
- Try “spicy paneer” followed by “swap the paneer for something less spicy”. Read the preview before confirming. “No” stops checkout and leaves your cart intact.
- Try “my usual” after an order. “Track order” and “cancel order” refer to the latest order. Cancellation closes after 30 seconds.
- For the double confirmation demo set the profile limit to ₹5,000, request “masala dosa”, then “make it ten”. Check the amount. Orders above ₹2,000 require two separate yes messages.
- Tap the microphone, wait for Listening and speak in English for up to ten seconds. Pause or tap again to finish. Whisper transcribes on the server. Ordinary voice requests run automatically. Review approval phrases and press Send. Use Upload audio if the mic is blocked. Replay repeats a reply. Limited Hinglish includes “teekha khana 300 ke andar” and “haan”. Meal suggestions change with India time.

## Conversations, accounts and shared orders

- Ask “show spicy options under 800”, then “the first one”, “make it two” or “swap it for something less spicy”. A selection generates a new preview. Say yes only after reviewing it.
- Hinglish examples include “masaledar khana 300 ke andar”, “ek aur”, “do kar do” and “nahi chahiye”.
- The optional Meal assistant downloads approximately 185 MB of SmolLM2 weights from Hugging Face on first activation. It classifies ambiguous taste requests in a browser worker. It can misclassify short phrases, so Genie asks before acting on its suggestions. The regular planner continues working without the model.
- Add a dish and choose Invite friends. Share the link privately. Recipients can add matching dishes from that kitchen for 30 minutes. The host sees the live cart and retains exclusive checkout control. Close invites revokes the link.
- GET /api/health reports the active storage engine and version. Run node persistence-test.js with TEST_URL set to verify registration, login, profile, order and cart retention. Set WAIT_VERSION to the incoming version before a redeploy to test across releases.

## Run locally

Install Node.js 24.18.1 or compatible Node 24 with node:sqlite.

~~~sh
npm ci
npm run model
npm start
# http://127.0.0.1:3000
npm test
npm run eval
npm run voice
node --expose-gc --max-old-space-size=128 voice-ui-test.js
~~~

See [.env.example](.env.example) for all variables. Copy it to .env and run node --env-file=.env --expose-gc --max-old-space-size=128 server.js to load overrides. Run tests in another terminal. Use PORT, HOST and DB to override the port, bind address and SQLite path. The included render.yaml provisions a free Node service. Use one process with this storage adapter. Keep the database outside public/. DATABASE_URL selects PostgreSQL. Without it, local development uses SQLite.

## Connect an MCP client

Create a fresh isolated test user. Run this in PowerShell.

~~~powershell
$base = 'https://twiggy-genie-dr20.onrender.com'
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$session.token
~~~

Use the returned token privately. In MCP Inspector choose Streamable HTTP, URL **https://twiggy-genie-dr20.onrender.com/mcp**, and header **Authorization** with value **Bearer YOUR_TOKEN**. Use the Inspector proxy for cross-origin requests. Tokens expire after 24 hours. Supported diets are veg, jain, eggetarian and nonveg. The endpoint returns a JSON object with one token field. The official SDK client in [check.js](check.js) demonstrates the complete protocol flow.

| Tool | Example arguments |
| --- | --- |
| search_restaurants | {"cuisine":"South Indian","veg":true,"min_rating":4,"max_price":400,"max_eta":50} |
| get_menu | {"restaurant_id":"R001"} |
| add_to_cart | {"dish_id":"D0001","quantity":1} |
| view_cart | {} |
| preview_order | {} |
| place_order | {"confirmation_id":"copy from preview_order after user approval"} |
| track_order | {"order_id":"copy from place_order"} |
| cancel_order | {"order_id":"copy from place_order"} |

Search and menu also accept query, diet, exclude_allergens, min_spice and max_spice. Results are profile filtered. Set mode to "set" for absolute quantity, zero to remove, or supply replace_dish_id for a swap. Show the exact preview and ask for consent. For totals above ₹2,000 ask again and pass extra_confirmed=true only after that second approval. External clients must collect consent themselves. An API flag cannot prove a person spoke.

REST clients can POST the same payloads to /api/TOOL_NAME with that bearer header. POST /api/signup takes the profile plus email and password (8–128 characters). POST /api/login takes email and password. PUT /api/profile replaces the profile. GET /api/state reads the current snapshot. POST /api/chat accepts {"text":"light lunch"} and streams SSE. GET /api/events streams profile, cart and order changes. POST /api/logout revokes the session.

## Evaluation

Measured locally on Node 24.18.1 with npm run eval against all 40 original prompts. Each case gets a fresh HTTP user. The script reads the streamed result, checks the cart and, where required and available, sends a separate yes and checks creation.

| Metric | Result |
| --- | ---: |
| Task success | 35/40 (87.5%) |
| Detected constraint violations | 0 |
| Mean tool calls per case | 3.325 |
| Mean local latency per case | 87.55 ms |
| Model API cost | $0 |

Timing excludes account creation and simulated typing delays. Hosting and local compute are excluded from model cost. The benchmark exercises the default server planner with catalogue ranking. Optional browser model suggestions are excluded. It handles a limited vocabulary and can miss free-form requests. The checks cover diet, tagged allergens, price, premature checkout and the first prompt's spice and ETA. They are programmatic proxies for the supplied expectations. Prompt 6 names a missing restaurant, so the separate R007 test checks an actual injected description.

**Misses** — #5 requests ten portions on a ₹400 profile. No qualifying meal exists, so it never reaches the double-confirmation step. #15 and #29 have no open matching chicken biryani in Delhi and Pune. #20 and #34 lack an open dessert kitchen in Mumbai and Hyderabad. These are counted as misses even though Genie safely declines. The script counts refusal as success only for explicit refusal/alternative checks or the missing restaurant injection case.

Run npm test for SDK discovery, user isolation, auth, closed shops, injection, allergens, diet, budget, quantity edits, swaps, stale/expired/replayed confirmations, high totals and cancellation. To target a deployed test instance, set TEST_URL to its HTTPS origin without a trailing slash. This creates demo accounts and simulated orders. Expiry and time progression unit checks still run locally.

## AI usage log

**Development.** OpenAI Codex assisted with interpreting the brief, writing application code, integration tests, evaluation scripts and documentation, debugging failures and deploying to Render. The supplied dataset and expected outcomes were retained.

**Runtime.** Whisper Tiny English transcribes short audio. Optional SmolLM2-135M-Instruct runs in the browser to suggest a taste category. The planner applies deterministic rules and calls MCP tools. Models cannot authorize checkout. Browser speech synthesis and a server WAV fallback read replies.

**Verification.** The official MCP SDK, synthetic audio, a fresh Incognito guest session, deployment persistence checks and a Gitleaks scan provided separate evidence. See README.md, ARCHITECTURE.md, HLD.md, LLD.md and generator.md for reproduction details.

**Hosting note.** This case study uses Render’s free PostgreSQL plan. The database expires 30 days after creation. To keep the demo running beyond that point, upgrade or migrate the database before it expires. [Render hosting terms](https://render.com/docs/free)
