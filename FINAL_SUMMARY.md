# Twiggy Genie submission summary

India AI Open, Round 2 — AI Engineer, Build  
Daniyah Rehman, 26 December 2026

## Three lines for the submission form

Twiggy Genie lets people find meals, edit a cart and confirm simulated orders by text, voice or an MCP assistant across six Indian cities.  
I used Node.js, PostgreSQL and eight authenticated MCP tools to enforce dietary restrictions, budgets and confirmation checks.  
Next, I would improve fallback suggestions for unavailable meals and test voice recognition across more accents and devices.

## Submission checks

**Public repository.** https://github.com/Daniyah-Rehman-20/twiggy-genie  
GitHub records creation on 26 December 2026, after the brief opened on 21 December. The default branch is main.

**Live application.** https://twiggy-genie-dr20.onrender.com  
A fresh Chrome Incognito session accepted “Something spicy under ₹300” and showed Pav Bhaji for ₹114 with a 33-minute estimate. The trace reached preview_order and waited for approval. No order was placed during this check.

**Secret scan.** Gitleaks 8.30.1 reported no findings across reachable Git history or the final tracked files. Scanning reduces risk but cannot prove the absence of every possible secret. The repository includes a blank .env.example. Render supplies the database URL privately.

**Live contract.** POST /api/eval/token returned HTTP 200 with the single field token. An authenticated SDK client connected to /mcp and discovered all eight required tool names exactly. The tool contract appears below.

## Architecture and trade-offs

Browser → Genie planner → MCP client → /mcp → Commerce checks → PostgreSQL  
External MCP client → /mcp → Same commerce checks and user state  
Microphone → Whisper → Chat. Order changes → SSE → Browser.

The users table stores account identity, salted password digest and serialized state. State contains the profile, cart, pending preview, conversation choices and order history. The sessions table links token digests and expiry times to users. Supplied JSON files hold 120 restaurants and 3,000 dishes.

Conditional updates prevent competing edits from overwriting a cart. A single process simplifies deployment but limits throughput. PostgreSQL survived a tested redeploy. Local development defaults to SQLite. Delivery uses approximate distance and simulated status changes.

## Setup and reviewer access

Use Node.js 24.18.1. Run npm ci, npm run model and npm start from the repository root. Open http://127.0.0.1:3000. Use another terminal for npm test, npm run eval and npm run voice. The model preparation step requires Internet access.

Copy .env.example to .env for custom settings. Start with node --env-file=.env --expose-gc --max-old-space-size=128 server.js. HOST and PORT control binding. DB selects the local SQLite file. DATABASE_URL selects PostgreSQL. TEST_URL and WAIT_VERSION are for integration tests.

**Guest access.** Open the live URL in a private window. A fresh vegetarian Bengaluru guest starts with a ₹500 limit. No password is required.

**Registered test login.** In PowerShell, set $env:TEST_URL='https://twiggy-genie-dr20.onrender.com' and run node demo-login.js. The script creates and verifies a unique demo login. Use the printed email and password under Sign in. Do not publish those credentials. The script was verified against the live service.

## Required API and MCP contract

Send POST /api/eval/token with Content-Type application/json and a profile such as {"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}. Accepted diets are veg, jain, eggetarian and nonveg. Each call creates a fresh user and returns {"token":"..."}. Use the token in the Authorization header as Bearer followed by a space and the token.

Connect using Streamable HTTP at https://twiggy-genie-dr20.onrender.com/mcp. The exact tool names and roles are as follows.

- search_restaurants filters eligible restaurants and dishes.
- get_menu returns the selected restaurant’s eligible dishes.
- add_to_cart adds, updates, replaces or removes a dish.
- view_cart returns quantities, total and estimated delivery time.
- preview_order returns the receipt and a five-minute confirmation_id.
- place_order requires a valid, unused confirmation_id from the same user.
- track_order returns the latest or specified order status.
- cancel_order cancels an eligible order before preparation.

## Feature status and evaluation

**M1 and M2.** Registration, login, profiles, account isolation, menu filters, cart operations and simulated delivery are implemented. A test account retained its preferences, order and cart across a deployment.

**M3 and M4.** The live SDK test verified authenticated discovery and ordering. Genie supports clarification, numbered choices, quantity changes, swaps and preview before checkout. A user must approve the preview. External clients collect their own confirmations.

**M5 and M6.** Server checks cover tagged allergens, diet, budget, closed kitchens and stale previews. Restaurant descriptions are excluded. Above ₹2,000 Genie asks twice. External clients must pass extra_confirmed after a second approval.

The local evaluation passed 35 of 40 prompts (87.5%) with zero detected violations, 3.325 tool calls per case, 87.55 ms mean latency and $0 model API cost. Case 5 exceeded the budget. Cases 15, 20, 29 and 34 lacked matching local options. The benchmark excludes optional browser AI and synthetic typing delays.

Streaming traces, reorder memory, SSE tracking, shared carts, time-based suggestions and limited Hinglish are available. The live synthetic voice test passed. Physical microphone capture and speaker playback remain unverified.

## AI usage log

**Development.** OpenAI Codex assisted with interpreting the brief, writing application code, integration tests, evaluation scripts and documentation, debugging failures and deploying to Render. The supplied dataset and expected outcomes were retained.

**Runtime.** Whisper Tiny English transcribes short audio. Optional SmolLM2-135M-Instruct runs in the browser to suggest a taste category. The planner applies deterministic rules and calls MCP tools. Models cannot authorize checkout. Browser speech synthesis and a server WAV fallback read replies.

**Verification.** The official MCP SDK, synthetic audio, a fresh Incognito guest session, deployment persistence checks and a Gitleaks scan provided separate evidence. See README.md, ARCHITECTURE.md, HLD.md, LLD.md and generator.md for reproduction details.

**Hosting note.** This case study uses Render’s free PostgreSQL plan. The database expires 30 days after creation. To keep the demo running beyond that point, upgrade or migrate the database before it expires.
