# KAI image generation

The shared USD-credit service supports `akash-flux2-klein-4b`, routed server-side to AkashML's `black-forest-labs/FLUX.2-klein-4B`. Initial support is text-to-image: one PNG, 1024×1024, four inference steps, prompts up to 4,000 characters. Editing and other sizes are not exposed in this release.

The published $0.014 supplier list price uses the standard 25% KAI markup: **$0.0175, or 17.5 KAI credits per image**. The quote has a separate image policy commitment; existing text tariff hashes, provider authorizations and prepaid journal identities are unchanged. The upstream catalog must advertise the pinned model and approved pricing formula before it is available. Unknown or increased pricing disables image generation.

Images use the same atomic financial ledger as chat. Admission holds remaining eligible daily free credits first, then membership credits, then purchased credits. Free-only sessions and API-key daily limits are enforced at admission. Hosted images never enter community-provider reward settlement.

## Routes

| Client | Catalog | Generate |
|---|---|---|
| Account session / Android | `GET /platform/api/images/models` | `POST /platform/api/images/generations` |
| API key | `GET /v1/images/models` | `POST /v1/images/generations` |
| Open Social | `imageModels` in `/open-social/overview` | `POST /open-social/images/generations` |
| Desktop's private credit transport | `/scheduler/koin/prepaid/image-models` | `/scheduler/koin/prepaid/image-generation` |

For the first three generation routes, send `{"model":"akash-flux2-klein-4b","prompt":"A friendly robot"}` and a stable `Idempotency-Key`. Account sessions also accept `freeOnly` and an explicitly selected `creditWallet`; omission preserves automatic wallet selection. API keys retain their configured credit preference. Open Social retains its wallet-ownership and optional linked-account checks. The native desktop transport injects credentials internally and uses a publisher-scoped 64-hex `requestId`.

The result contains `data[0].b64_json`, `data[0].mime_type`, the model, a stable request ID, and `kai` cost/source amounts. No client receives the AkashML key. The server validates a complete bounded PNG and its dimensions before creating the signed image receipt. Image bytes are encrypted at rest for seven-day recovery; prompts are not persisted in the invoice or asset table. Durable ledger records survive asset expiry.

## Recovery and activation

Save each image intent before submitting. Recovery resends the exact ID, prompt, credit account and preferences, so it reads the existing charged image without another supplier request or debit. Edited retries are rejected. Failed or interrupted attempts are not automatically replayed. Explicitly starting a new intent can generate another billable image.

Deploy the image modules together with the gateway/router/provider changes. Use the existing clean-drain deployment process, preserving the active configuration, SQLite files, encryption key and AkashML key. `TestRuntime` extends the configured eligible free-model list with this model without increasing any daily account, origin, network or concurrency budget. The protected upstream key already used by chat is reused server-side. Verify authenticated `imageModels` availability before testing the three client controls; catalog reads do not spend credits. No production deployment, live supplier generation, installer signing or APK signing is performed by the source tests.

Run `node --test scripts/probe-image-generation.js` for synthetic supplier-wire, atomic free/membership/paid funding, signed receipts, restart recovery, reward exclusion, API limits, browser sessions and Open Social ownership tests. These are local fixtures, not live GPU or image-quality verification.
