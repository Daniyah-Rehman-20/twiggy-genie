# Twiggy Genie · Low-level design

[System context](HLD.md) · [Rebuild and test](generator.md)

## Interfaces and ownership

| Module | Entry points | Responsibilities |
| --- | --- | --- |
| public/app.js | connect, chat, events, render | Token lifecycle, profile forms, incremental SSE parsing, receipt and cart rendering |
| public/voice.js and capture.js | installVoice, Capture.process | Acquire microphone on click, sample, resample, upload, replay |
| speech.js and prepare.js | warm, speak, voiceRoutes | Load model once, transcribe PCM, synthesize WAV and prepare ONNX weights |
| server.js | runTurn, change, read, state, stream | HTTP authentication, SDK transport, optimistic concurrency and persistence |
| agent.js | respond(user, input, call) | Interpret commands, rank candidates and orchestrate MCP calls |
| commerce.js | specs, execute, summary, status | Zod schemas, catalogue, price and eligibility checks, order state machine |

## Storage model

~~~mermaid
erDiagram
  USERS ||--o{ SESSIONS : authenticates
  USERS ||--|| STATE : contains
  STATE ||--o{ CART_LINE : holds
  STATE ||--o| PREVIEW : reserves
  STATE ||--o{ ORDER : owns
  RESTAURANT ||--|{ DISH : offers
  DISH ||--o{ CART_LINE : identifies
  USERS {
    integer id PK
    text email UK
    text salt
    text pass
    text state
  }
  SESSIONS {
    text hash PK
    integer uid
    integer expires
  }
  STATE {
    object p
    object cart
    number cap
    object pending
    object ask
    array orders
  }
~~~

Only USERS and SESSIONS are SQL tables. STATE is serialized into users.state. Restaurants and dishes are immutable JSON files. The diagram shows logical ownership. Guest emails and password digests are null. Passwords use scrypt with a random 32-byte salt and 64-byte result. A random 32-byte token is issued for 24 hours. The server stores its SHA-256 digest. All expirations and order creation times are Unix milliseconds.

## HTTP contracts

All routes below require Authorization Bearer except the three identity creation routes. The server checks same-host browser origins for dynamic routes. Static files are public.

| Request | Input | Output |
| --- | --- | --- |
| POST /api/eval/token | profile | Fresh token |
| POST /api/signup | profile plus email and password | New account token |
| POST /api/login | email and password | Existing account token |
| POST /api/logout | empty object | Revoked session |
| PUT /api/profile | complete profile | Saved profile after cart validation |
| GET /api/state | none | profile, cart and ten most recent orders |
| GET /api/events | none | SSE snapshots on changes |
| POST /api/chat | text of 1–500 characters | SSE tool, chunk and state events |
| POST /api/transcribe | audio/pcm, 16 kHz mono signed little-endian 16-bit | JSON text |
| POST /api/speak | text of 1–600 characters | WAV bytes |
| POST /mcp | Streamable HTTP JSON-RPC | SDK result with structuredContent or tool error |
| POST /api/TOOL_NAME | same tool arguments | JSON result |

A profile has city, diet, allergens, budget, address and optional paired latitude and longitude. The budget defaults to ₹500. Profiles that conflict with an existing cart are rejected. The cart is keyed by dish ID. Totals are computed from catalogue prices on the server.

## Tool contracts

| Name | Main arguments | Result and invariant |
| --- | --- | --- |
| search_restaurants | optional query, cuisine, veg, diet, exclude_allergens, max_price, min_rating, max_eta, min_spice, max_spice | Local open restaurants with matching dishes and minimum ETA and price |
| get_menu | restaurant_id plus filters | Restaurant metadata and eligible dishes. Rating applies to dishes here |
| add_to_cart | dish_id, optional quantity, mode, restaurant_id and replace_dish_id | Cart after validation. Add or set 0–100 units. Zero removes |
| view_cart | empty object | Items, total and longest ETA |
| preview_order | empty object | Cart plus address, confirmation_id, expires_at and requires_extra_confirmation |
| place_order | confirmation_id and optional extra_confirmed | Single-use order snapshot |
| track_order | optional order_id | Current status for owned order or latest |
| cancel_order | order_id | Owned order cancelled before preparation |

The SDK advertises both input and output schemas. The REST adapter calls the same execute function. Tool names are checked against own properties of specs. A dish is eligible only if its restaurant is local and open, its veg_type and Jain flag meet profile policy and no normalized tagged allergen conflicts. The narrower request constraints apply to search. Travel minutes are ceil(2 × 111.2 × hypot(deltaLat, deltaLng × cos(userLatitudeInRadians))). Menu ETA adds preparation minutes. Cart total is the sum of price × quantity. At most one restaurant may be represented.

## Turn transaction

1. Resolve the bearer session, deserialize the owner state and retain its original serialization.
2. Create a random turn ID and store the staged state and authenticated session digest in a process-local Map.
3. Initialize an SDK client on the actual loopback listener. Pass the original bearer and the private x-genie-turn header. The server accepts the staged state only on /mcp and only for that session.
4. Run the planner. Every call passes through the official transport, server handlers and Zod validation. Send a trace containing tool, transport, ok and elapsed milliseconds. Do not send the confirmation ID in trace events.
5. Update the row only if the original serialization still matches and the session is valid. A competing cart edit causes a conflict reply. Failed turns discard the staged copy. Remove the Map entry and close the client even on failure.
6. Send reply chunks followed by the committed snapshot. A successful tool event indicates staged execution. The final state is authoritative.

## Order state machine

~~~mermaid
stateDiagram-v2
  [*] --> Cart
  Cart --> Preview: preview_order
  Preview --> Cart: edit or invalidation
  Preview --> ExtraApproval: yes above INR 2000
  ExtraApproval --> PLACED: second yes with valid ID
  Preview --> PLACED: yes at or below INR 2000
  PLACED --> ACCEPTED: 15 s
  ACCEPTED --> PREPARING: 30 s from creation
  PREPARING --> OUT_FOR_DELIVERY: 45 s from creation
  OUT_FOR_DELIVERY --> DELIVERED: 60 s from creation
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
~~~

An expired UUID fails placement after 300 seconds. Obtain a new preview. Placement recomputes the cart and compares the item snapshot and total. The order write consumes pending and ask, clears cart and resets cap. The external client is responsible for actually asking a second time before setting extra_confirmed. The application cannot attest to a human action in an independent client.

## Speech pipeline and errors

Capture collects mono Float32 blocks. After a sample above 0.028, roughly 1.45 seconds of quiet ends recording. A second tap stops immediately. Maximum recording time is 9.8 seconds. Files are limited to 4 MB and ten seconds. The browser averages source samples into 16 kHz PCM and posts at most 320,000 bytes. The server rejects clips under 0.25 seconds or odd byte lengths. RMS below 0.002 returns 422. The model processes one clip at a time, rejects overlap with 429 and returns 503 on inference failure. The server does not place orders from the transcription route.

The client reads replies using browser speech synthesis. Playback failure or a 2.2-second start timeout triggers authenticated server WAV synthesis. Starting capture cancels previous playback. Replay is available when autoplay fails. A denied microphone leaves typing and audio upload available.

## Validation strategy

check.js verifies SDK schemas, direct API policy, session ownership and multi-turn commands. voice-test.js generates a known WAV phrase, resamples it, checks recognition and tool traces, compares the cart from an independent SDK client, confirms, tracks, cancels and reads SSE. Synthetic input cannot establish microphone permissions or recognition accuracy across accents. See generator.md for device checks and failure reproduction.


## M1 and M4 release

storage.js selects pooled PostgreSQL when DATABASE_URL is present. Local runs default to SQLite. Tests use in-memory SQLite unless TEST_URL points at a running service. Conditional updates guard against concurrent edits. No data is copied from an earlier ephemeral deployment.

The optional browser worker uses HuggingFaceTB/SmolLM2-135M-Instruct q4 via Transformers.js. It compares next-token scores for five taste labels. Only a supported label can prompt a clarifying question. No model output can confirm checkout. Numbered options expire in five minutes. A subsequent selection calls add_to_cart and preview_order through MCP. The standard planner remains available while the model loads.

POST /api/group/start issues a private, rotating 30-minute invitation for an existing cart. POST /api/group/join takes invite and optional dish_id. The server intersects host and guest menu eligibility, checks the remaining budget and invalidates prior previews on changes. POST /api/group/close revokes the invite. Guest responses omit the host address, identity and orders. Checkout closes the invitation.

**Hosting note.** This case study uses Render’s free PostgreSQL plan. The database expires 30 days after creation. To keep the demo running beyond that point, upgrade or migrate the database before it expires. [Render hosting terms](https://render.com/docs/free)
