# Twiggy Genie · High-level design

[Live service](https://twiggy-genie-dr20.onrender.com) · [Implementation details](LLD.md) · [Generation and verification](generator.md)

## Scope and boundaries

A customer uses speech, text or a third-party MCP client to discover a meal, change a cart, approve an exact preview and follow a simulated delivery. A single Node service contains the web agent, speech adapter, commerce API, simulator and MCP server. The components use one database and one read-only catalogue. Payment, real-world dispatch and geocoding are outside this simulation.

~~~mermaid
flowchart LR
  B[Genie web client] -->|PCM| W[Speech adapter]
  W -->|Transcript| B
  B -->|Chat| A[Genie planner]
  A -->|SDK client over loopback HTTP| M[MCP server]
  X[External MCP assistant] -->|HTTPS bearer| M
  B -->|Cart controls and profile| R[REST API]
  M --> C[Commerce policies]
  R --> C
  C --> D[(PostgreSQL)]
  C --> J[Catalogue JSON]
  D --> S[Status simulator]
  S -->|Authenticated SSE| B
  A -->|Trace and reply stream| B
  B --> T[Browser speech or WAV fallback]
~~~

## Key decisions

| Decision | Rationale | Trade-off |
| --- | --- | --- |
| One Node process, one public origin | Allows a single free deployment and one identity boundary | Process memory and local disk constrain scale |
| Official SDK on both ends of the agent | External assistants and Genie exercise the same schemas and protocol | Each chat turn initializes a new MCP client |
| Deterministic planner plus Whisper | Server-side speech works without a browser recognition provider or a paid API | Limited language understanding and English speech only |
| Per-turn isolated snapshot | A failed second tool cannot leave a partially edited cart | Concurrent changes require the customer to review again |
| Read-time order simulation | No queue or scheduled worker is needed | Progress follows elapsed wall time |
| SSE snapshot delivery | Reconnecting clients can rebuild current UI state | One read per connected client each second |

## Main user journey

~~~mermaid
sequenceDiagram
  actor U as Customer
  participant B as Browser
  participant S as Speech
  participant A as Genie
  participant M as MCP
  participant D as Commerce and PostgreSQL
  U->>B: Tap mic and request a spicy lunch
  B->>S: Authenticated 16 kHz PCM
  S-->>B: Transcript
  B->>A: POST /api/chat
  A->>M: Initialize with customer bearer
  loop view_cart, search_restaurants, add_to_cart, preview_order
    A->>M: tools/call
    M->>D: Validate and stage result
    D-->>M: Typed result
    M-->>A: Structured content
    A-->>B: Tool event
  end
  A->>D: Compare and commit snapshot
  A-->>B: Preview and cart snapshot
  B-->>U: Display and read preview
  U->>B: Confirm after review
  B->>A: Separate yes turn
  opt Above INR 2000
    A-->>B: Ask for second approval
    U->>B: Explicit second yes
    B->>A: Second yes turn
  end
  A->>M: place_order with preview ID
  M->>D: Validate and consume pending preview
  A->>D: Commit order and clear cart
  D-->>B: Status snapshots via SSE
~~~

## Trust and failure boundaries

- A guest receives a fresh isolated account. Registered users authenticate with email and password. The server resolves ownership from a hashed session token. A caller cannot select an arbitrary user ID.
- The planner never receives restaurant descriptions. Dataset values do not select tools or authorize purchases. Code rechecks diet, allergens, city, open status, quantity and price.
- Speech recognition can mishear an amount or dish. The web client displays the transcript and a priced cart. Explicit confirmation is separate. Audio uploads and recognized confirmation phrases are held for manual submission.
- A failed MCP call discards staged changes. A disconnected response may follow a successful commit. Refresh state before repeating a mutation.
- Audio exists in request and inference memory. Application code does not write recordings to disk. Browser voices can depend on OS or browser services. The server uses local inference after model preparation.

## Deployment and scaling

Render builds the main branch with npm ci and node prepare.js. The model is cached during build. The server binds the provided port, serves static assets and uses loopback for its internal MCP client. Check the actual deployed revision because a repository push alone may not trigger a deploy.

Free hosting can sleep. Speech processes one request at a time and returns HTTP 429 when occupied. This is a demo deployment. For durable multi-instance operation, add explicit version columns to PostgreSQL, move staged turns out of process or introduce a transactional application API, isolate inference behind a bounded queue and publish order events to shared subscribers. Add rate limits, retention controls and service monitoring before accepting real customer data.

## Verification

Use npm test for policy and protocol checks, npm run voice for cross-client audio integration and npm run eval for the 40 supplied text tasks. The voice test verifies server transcription and speech synthesis with a synthetic fixture. Real microphone permission, hardware and browser playback require a separate device check.


## M1 and M4 release

storage.js selects pooled PostgreSQL when DATABASE_URL is present. Local runs default to SQLite. Tests use in-memory SQLite unless TEST_URL points at a running service. Conditional updates guard against concurrent edits. No data is copied from an earlier ephemeral deployment.

The optional browser worker uses HuggingFaceTB/SmolLM2-135M-Instruct q4 via Transformers.js. It compares next-token scores for five taste labels. Only a supported label can prompt a clarifying question. No model output can confirm checkout. Numbered options expire in five minutes. A subsequent selection calls add_to_cart and preview_order through MCP. The standard planner remains available while the model loads.

POST /api/group/start issues a private, rotating 30-minute invitation for an existing cart. POST /api/group/join takes invite and optional dish_id. The server intersects host and guest menu eligibility, checks the remaining budget and invalidates prior previews on changes. POST /api/group/close revokes the invite. Guest responses omit the host address, identity and orders. Checkout closes the invitation.

**Hosting note.** This case study uses Render’s free PostgreSQL plan. The database expires 30 days after creation. To keep the demo running beyond that point, upgrade or migrate the database before it expires. [Render hosting terms](https://render.com/docs/free)
