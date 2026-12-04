# FLUX sizes and reference editing

This release extends the installed RPC recovery release `dc07b12e878e078e8f3bd4846679f4d926457d65`. It retains 100 daily free credits and the existing free → membership → purchased funding order. No contract, key, wallet, pricing-oracle or dependency changes are required.

On the KAI scheduler VPS:

```bash
sudo git clone --branch codex/mobile-chats-image-editing --single-branch https://github.com/therexdev/kai.git /opt/kai-image-editing-20261204
cd /opt/kai-image-editing-20261204
sudo npm ci
sudo node deploy/koin-mainnet/update-image-editing.js
```

The updater requires the exact active base release, runs the inherited billing and recovery probes, drains existing jobs, checks writer locks, preserves the current payment journal and verifies health. If the base differs it stops before changing the service. Follow the existing daily-free-credit/RPC-recovery updates first; never bypass the release guard or restore an old payment database.

`/health` and `/open-social/capabilities` must report `imageEditingVersion: 1`. The existing gallery remains private to the authenticated OpenSocial account. A newly edited image is a separate saved image; deleting it does not delete its reference or source.

The API accepts one optional `reference` (PNG base64, ≤700,000 characters, decoded dimensions ≤1024 each), `size`, and optional `maxCharge` in USD atoms. OpenSocial converts JPEG/PNG/WebP references locally, strips metadata and resizes them to this bound. URLs are not accepted as references. The provider receives multipart `/v1/images/edits`; ordinary generations retain JSON `/v1/images/generations`.

Supported sizes: 1024×1024, 1536×1024, 1024×1536, 2048×1152, 1152×2048, 2048×2048, 3072×2048 and 2048×3072. Advertised sizes respect the live provider ceiling. One image, four inference steps, at most six megapixels. Complete PNG validation requires the exact requested dimensions before charging. A wrong-size or failed response releases reserved credits.

Pricing retains the standard 25% markup. Default generation is 17.5 credits; 2048×2048 is 21.25; 3072×2048 is 23.75. One reference adds 1.25 credits. Integer atom arithmetic rounds upward only at the atom boundary. Existing 1024×1024 request hashes, quotes and recovery receipts are unchanged; new quote commitments bind size and reference bytes. Interrupted requests recover the same job and cannot silently change size/reference or create a second charge.

Provider contract checked December 4, 2026:
- https://akashml.com/docs/api-reference/images/post-v1-images-edits
- https://akashml.com/docs/api-reference/images/post-v1-images-generations
- https://akashml.com/docs/guides/pricing

Validation uses mocked provider responses and real credit-ledger fixtures. No paid live image request or production update was run from the development environment.
