# One-time Open Social / KAI boundary cleanup

This removes Open Social membership quote signing and pricing from KAI. The
service retains its agent, image generation, credit purchases, account linking,
and irreversible receipt verification for included AI credits. The external
Open Social contract may rotate its own quote signer without a KAI private key
or a matching KAI signing-policy change. Membership prices/plan definitions no
longer live in KAI production code.

Existing saved agent conversations/images, purchased balances, monthly grants,
spent amounts, financial journals, KAI signing keys and native pricing settings
are preserved. No KAI desktop update is needed. Old membership quote tables are
retained as historical data; no new membership quotes are signed here.

Deploy the independent Open Social Members service on osp-harbinger first.
Before rotating the Open Social contract signer, install this one-time cleanup
on koinos-scheduler (active image-editing base 0e696e55fc60ac24680d4cc2931ec32a2e665777):

```bash
git clone --single-branch --branch codex/project-boundary-audit https://github.com/therexdev/kai.git /opt/kai-osp-boundary-cleanup-20261208
cd /opt/kai-osp-boundary-cleanup-20261208
npm ci --include=dev --ignore-scripts
/usr/bin/node deploy/koin-mainnet/update-open-social-boundary.js
```

The guarded updater runs billing/recovery/agent tests, drains normally, keeps
financial state and checks public/local capabilities. Membership quote requests
then return HTTP 410; install the new Open Social frontend during the coordinated
cutover. Agent and credit APIs remain at their existing URLs. An existing quote
review may expire during cutover; an already-paid immutable membership receipt
remains valid and can still grant its approved AI credits after finality.

This cleanup is not the retired shared-pool pricing installer. Do not change
KAI's runtime purchasePricing setting for an Open Social membership update.
