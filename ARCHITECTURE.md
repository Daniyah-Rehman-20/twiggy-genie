# Architecture and walkthrough

[High-level design](HLD.md) · [Low-level design](LLD.md) · [Generator](generator.md)

## Request path

~~~mermaid
flowchart TD
  Web[Genie web client] -->|Audio| Voice[Whisper]
  Voice -->|Transcript| Web
  Web -->|POST /api/chat| Planner[Planner and MCP SDK client]
  Planner -->|Streamable HTTP| MCP[Authenticated /mcp]
  External[External MCP client] --> MCP
  MCP --> Policies[Commerce validation]
  Web -->|Direct cart controls| REST[REST adapter]
  REST --> Policies
  Policies --> Catalogue[Read-only JSON catalogue]
  Policies --> Database[(PostgreSQL or local SQLite)]
  Database --> Status[Order simulator]
  Status -->|SSE /api/events| Web
~~~
- **server.js** mounts Express and stateless Streamable HTTP. Every MCP request gets its own server and transport. The bearer middleware resolves the session owner before any tool runs. Clients never choose a user ID. Passwords use salted scrypt. The session table stores a SHA-256 digest of a random 256-bit bearer token. Tokens are kept in browser local storage for this demo.
- **commerce.js** defines eight input and output contracts and their shared handlers. Genie uses the official MCP SDK over loopback HTTP. A session-bound turn stages mutations until a conditional PostgreSQL update commits the result. Restaurant descriptions are removed at ingestion. Menu names are treated as text and never as commands.
- **agent.js** uses a deterministic intent parser. It extracts dish terms, quantities, time and spending limits, applies hard filters, then ranks eligible dishes by rating and ETA with a light-meal preference. A missing target or vague request triggers one question. A failed exact match leaves the existing cart alone. A swap checks the resulting cart before committing. Reorder replays the most recent non-cancelled order through current policy.
- **public/** contains the web client. Streaming tool names arrive during execution and the server sends the reply in word chunks. Each authenticated SSE connection checks for changed snapshots once per second. New chat clears the visible conversation and retains the server cart.

## Data model and consistency

The users table has a numeric ID, unique nullable email, salt, password digest and a JSON state column. The state groups profile, dish-to-quantity map, meal limit, latest preview, chat confirmation stage and order snapshots. Sessions map token digests to user IDs and expiry timestamps. Standalone edits compare the original serialized state before committing. Chat uses an isolated copy while awaiting SDK calls. A compare-and-swap rejects conflicting updates. Exceptions skip the write. Multiple replicas would require transactional locking or optimistic version checks.

The city and is_open dataset fields determine serviceability. Travel minutes equal the ceiling of twice the approximate straight-line distance in km (30 km/h). Use supplied latitude and longitude together or the city centre. Free-text addresses are displayed without geocoding. ETA adds dish prep time. A single kitchen prepares items concurrently, so cart ETA takes the maximum. Totals sum unit prices times quantities, with no extra fees. Dietary and allergy filtering relies on dataset tags. Unknown ingredients and cross-contact cannot be verified.

## Confirmation invariant

1. Preview rechecks cart eligibility and issues a random UUID tied to this user's snapshot and a five-minute deadline.
2. Cart or profile changes revoke it. The latest preview supersedes older ones. A bare yes without a matching chat prompt can only show a preview.
3. Placement compares the ID, deadline, current items, quantities and total. Above ₹2,000 the web agent records the first yes and waits again. The MCP caller must supply additional approval.
4. The same state write records the order, clears the cart and consumes the preview. Concurrent requests on this process cannot both use it.

Status starts at PLACED, then advances every 15 seconds through ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Cancellation before preparation is terminal. Simulation time is accelerated independently of the displayed meal ETA.

## Debugging example

The initial parser used a request limit only during search. A later quantity change could fit the profile while exceeding the original request. The cart now stores the lower meal cap and checks the whole resulting total on each mutation. The regression case starts with a ₹5,000 profile, asks for something spicy under ₹300 and changes it to ten. The original affordable cart survives. Sample #5 illustrates the opposite problem. Its ₹400 cap blocks the high-value scenario, so the SDK test separately uses six ₹343 dosas to exercise the second approval.

## Deployment limits

This is a single-instance competition demo. Free web hosting sleeps when idle. Production would need durable transactional storage, abuse controls for signup and evaluation routes, session cleanup, monitoring and stronger browser token isolation. Voice uses server-side Whisper, browser playback and server WAV fallback. A microphone requires device permission. Time-limited group invitations support additions only.



## M1 and M4 release

storage.js selects pooled PostgreSQL when DATABASE_URL is present. Local runs default to SQLite. Tests use in-memory SQLite unless TEST_URL points at a running service. Conditional updates guard against concurrent edits. No data is copied from an earlier ephemeral deployment.

The optional browser worker uses HuggingFaceTB/SmolLM2-135M-Instruct q4 via Transformers.js. It compares next-token scores for five taste labels. Only a supported label can prompt a clarifying question. No model output can confirm checkout. Numbered options expire in five minutes. A subsequent selection calls add_to_cart and preview_order through MCP. The standard planner remains available while the model loads.

POST /api/group/start issues a private, rotating 30-minute invitation for an existing cart. POST /api/group/join takes invite and optional dish_id. The server intersects host and guest menu eligibility, checks the remaining budget and invalidates prior previews on changes. POST /api/group/close revokes the invite. Guest responses omit the host address, identity and orders. Checkout closes the invitation.
## Design trade-offs

| Decision | Benefit | Cost |
| --- | --- | --- |
| One process with loopback MCP | Genie and external clients share schemas and safeguards | Each turn opens a client. Staged snapshots require the same process. |
| Per-user JSON state | Cart changes and preview revocation commit together | Concurrent edits may need retries. Long histories increase write size. |
| Managed PostgreSQL | Preserves account data across application redeployments | Requires a separate database connection and service. |
| Deterministic checkout and optional model | Eligibility and authorization are testable in code | The planner can miss unfamiliar requests. |

**Hosting note.** This case study uses Render’s free PostgreSQL plan. The database expires 30 days after creation. To keep the demo running beyond that point, upgrade or migrate the database before it expires. [Render hosting terms](https://render.com/docs/free)
