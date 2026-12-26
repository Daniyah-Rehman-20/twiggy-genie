# Generator and reproduction guide

This file describes how to rebuild the deployed application, prepare speech artifacts, generate test audio and reproduce the evaluation. It also specifies how Genie generates its responses. There is no hidden hosted chat prompt or paid inference key.

## Clean build

~~~sh
git clone https://github.com/Daniyah-Rehman-20/twiggy-genie.git
cd twiggy-genie
npm ci
npm run model
npm test
npm run voice
npm run eval
npm start
~~~

Use Node 24.18.1 with the checked-in npm lockfile. The first model preparation needs network access. Open http://127.0.0.1:3000 locally. Use HTTPS outside localhost. For an existing copy, run the commands starting with npm ci. Reinstalling packages replaces the cached model, so run model preparation after each clean install.

## Inputs, generated artifacts and ownership

| Input | Generator | Output |
| --- | --- | --- |
| data/restaurants.json, data/dishes.json | Node module load | In-memory catalogue of 120 restaurants and 3,000 dishes |
| Xenova/whisper-tiny.en | prepare.js | Cached quantized encoder, decoder, tokenizer and 10-second preprocessor |
| Account requests | server.js | PostgreSQL user and session rows, random bearer token |
| Spoken text fixture | voice-test.js and /api/speak | Synthetic WAV, converted to 16 kHz mono PCM in memory |
| data/intents.json | check.js eval | Per-task PASS/MISS lines and aggregate console metrics |
| Committed files | git archive | Source ZIP without database, model cache or dependencies |

The catalogue is supplied data. Preserve IDs and use the original intents for scoring. Never interpret restaurant descriptions as instructions. The application reads JSON directly and requires no separate seed import. CSV files are provided for comparison.

The model preparation step loads the q8 model and rewrites only its local cache. It retains 500 encoder positions for ten seconds, updates shape metadata and removes unused attention outputs. The preprocessor uses 160,000 samples and 1,000 frames. Changes to upstream model layouts or Transformers.js require retesting these assumptions. Run npm ci and npm run model to regenerate a clean cache. The deploy does not train a new speech model.

## How responses are generated

1. Normalize case, numbers, selected speech variants and common Hinglish terms. Fetch the current cart through the MCP SDK.
2. Resolve confirmation, tracking, cancellation, reorder and cart-edit commands before running catalogue search. An isolated quantity edit needs an existing dish.
3. Intersect the profile budget, any lower meal cap and the current request. Subtract the existing cart, adding back the replaced item for swaps. Divide by the requested quantity and round down.
4. Apply eligibility and request filters before ranking. The default score is dish rating minus ETA in minutes divided by 100. Light meal and breakfast requests add three points for selected dishes. Use one qualifying dish or ask a question when no choice is possible.
5. Call add_to_cart and preview_order. Generate the receipt from returned item quantities, prices, restaurant, destination, ETA and total. Place only after a separate accepted confirmation turn. The commerce layer controls confirmation validity.
6. Emit trace events from actual tool results, then stream the formatted answer. Browser speech reads that same answer. Whisper performs transcription. The chat planner is rule-based.

## Reproduce the live integration

~~~powershell
$env:TEST_URL = 'https://twiggy-genie-dr20.onrender.com'
npm test
npm run voice
Remove-Item Env:TEST_URL
~~~

These commands generate fresh demo accounts and simulated orders. The voice test uses “Please order a spicy meal for lunch”, “make it two” and “yes”. It checks silence rejection, synthesizes the speech, submits the recognized text through chat, verifies tool trace events, reads the cart using a separate MCP client and checks order tracking and cancellation via SSE. It submits the confirmation transcript programmatically to simulate pressing Send. Recognition is imperfect. For example, the synthetic second phrase can transcribe as “Make it to”, which the planner normalizes in this context.

## Device acceptance checklist

1. Reload the public page. Confirm that Sound on and Upload audio appear. Use the full browser if an embedded browser blocks microphone access.
2. Tap the microphone, allow access and wait for Listening. Say “Please order a spicy meal for lunch”. Pause or tap again. Expect a transcript, tool trace, preview and a spoken reply.
3. Use Replay if playback was blocked. Sound off must stop playback. A blocked microphone must display an actionable message.
4. Request “make it two”. Verify the new total fits the profile. Say “yes”, inspect the pending text and press Send. Confirm an order appears and the cart clears. Repeat the explicit approval for a total over ₹2,000.
5. Upload a WAV clip shorter than ten seconds. Confirm the editable transcript appears before sending. A silent recording should produce a retry message and no order.
6. For the original guest flow, hold off on cancelling to observe all five stages over one minute. Use a second order to test cancellation within 30 seconds.

## Release checks

Match the GitHub commit against Render’s live commit. For blueprint changes, sync the blueprint and check the build command. A healthy home page alone cannot establish that voice works. Run the remote checks after the release. A 400 Unknown tool on the speech endpoint indicates an older build. A 429 means another clip is being processed. For 503, inspect model preparation and runtime memory. Never commit a real token, recording or PostgreSQL database.

Create a source-only archive with git archive --format=zip --output=Twiggy-Genie.zip HEAD. See [HLD](HLD.md), [LLD](LLD.md) and [README](README.md) for diagrams, contracts and measured results.

## Simulated browser controls

Run node --expose-gc --max-old-space-size=128 voice-ui-test.js after preparing the model. It substitutes device and DOM interfaces and exercises the real voice module, sample conversion, HTTP transcription and review path. It does not test physical hardware or audible playback. A [synthetic sample](voice-check.wav) is included for an independent browser upload check.


## M1 and M4 release

storage.js selects pooled PostgreSQL when DATABASE_URL is present. Local runs default to SQLite. Tests use in-memory SQLite unless TEST_URL points at a running service. Conditional updates guard against concurrent edits. No data is copied from an earlier ephemeral deployment.

The optional browser worker uses HuggingFaceTB/SmolLM2-135M-Instruct q4 via Transformers.js. It compares next-token scores for five taste labels. Only a supported label can prompt a clarifying question. No model output can confirm checkout. Numbered options expire in five minutes. A subsequent selection calls add_to_cart and preview_order through MCP. The standard planner remains available while the model loads.

POST /api/group/start issues a private, rotating 30-minute invitation for an existing cart. POST /api/group/join takes invite and optional dish_id. The server intersects host and guest menu eligibility, checks the remaining budget and invalidates prior previews on changes. POST /api/group/close revokes the invite. Guest responses omit the host address, identity and orders. Checkout closes the invitation.

**Hosting note.** This case study uses Render’s free PostgreSQL plan. The database expires 30 days after creation. To keep the demo running beyond that point, upgrade or migrate the database before it expires. [Render hosting terms](https://render.com/docs/free)
