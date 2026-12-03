# Activate KAI image generation

This is a code-only update from the reviewed Open Social encrypted-history release `8cc537a1f606b3228639b346fff65d4b167d09e6`. It also carries the existing provider-authorization renewal fix. It preserves active configuration, keys, free-credit ceilings, purchased balances, membership grants and all transaction records. Unknown installed base releases stop before changing the service.

Use a fresh checkout of this image-feature branch, install the locked test dependencies with `npm ci --ignore-scripts`, and run as root with system Node 22 or later:

```sh
/usr/bin/node deploy/koin-mainnet/update-images.js
```

The updater runs isolated accounting and transport probes before downtime, stages a verified immutable source tree, waits for a normal service exit, snapshots the consistent stopped state, checks writer leases, switches only the code directory and starts the same service. It never rolls back payment history, forces a kill deadline, changes a model's text tariff or grants a new free budget. Interrupted deployment resumes its recorded plan. Re-run from the same reviewed checkout rather than creating a new release mid-update.

Verify `imageGenerationVersion: 1` in health and Open Social capabilities. Read the authenticated `imageModels` catalog to confirm that the existing protected AkashML account actually advertises FLUX.2 klein 4B with the reviewed supplier pricing formula. Catalog reads are free; the updater never generates a paid image. Supplier availability and output quality still require a separately observed live request.

Release the matching Core transport and signed Assistant plugin, signed Android APK, and Open Social web build after their respective native/release checks. Existing installed clients do not gain a new image button merely from updating this server. Do not publish unsigned replacement desktop installers or a differently signed Android update.
