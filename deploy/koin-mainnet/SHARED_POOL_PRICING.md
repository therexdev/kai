# Retired: shared KAI pricing installer

Do not run the commands below. The owner requires Open Social membership and pricing authority to be independent of Koinos AI. Both installer entry points are disabled. The independent Open Social rollout supersedes this proposal.

# Open Social shared-pool pricing

Use the same Ethereum Uniswap v4 vKOIN/USDT pool as Koin Vault and Koinos AI:
`0xd833a3afa936ca389966a9ed3a3d9abf7ec45c11b0d575aaaf6ca4d354687da6`.
Memberships and credits remain priced in USD and paid in native KOIN. The existing
contracts verify the server's signed offers; no contract deployment is needed.

## Install on the KAI scheduler VPS

This extends the image-editing release
`0e696e55fc60ac24680d4cc2931ec32a2e665777`. The sponsor VPS already has the
separate paid-membership daily-Mana exemption from Open Social 0.16.5.
Run these commands as root on **koinos-scheduler**, not osp-harbinger:

```bash
git clone --branch codex/shared-pool-pricing --single-branch https://github.com/therexdev/kai.git /opt/kai-shared-pool-pricing-20261208
cd /opt/kai-shared-pool-pricing-20261208
npm ci --include=dev --ignore-scripts
/usr/bin/node deploy/koin-mainnet/update-shared-pool-pricing.js
```

After the code updater succeeds, run the activation helper from the installed
release. It checks the live price and primes its cache as the service user before
changing pricing or draining the running service:

```bash
cd "$(systemctl show kai-koin-prepaid.service --property=WorkingDirectory --value)"
/usr/bin/node deploy/koin-mainnet/activate-shared-pool-pricing.js --enable-uniswap
curl --fail --silent --show-error https://credits.koinosai.com/open-social/capabilities
```

The response must report `sharedPoolPricingVersion: 1` and `purchasePricing` with
`source: "uniswap-v4-vkoin-usdt"`, `state: "ready"`, `restartCacheVersion: 1`,
`windowSeconds: 300`, and policy hash
`f6b6ec368eb6328c13ffa187bcba05c834a3e54ecc886e8771a3969e8c222201`.
Upload the complete Open Social 0.16.6 frontend to the existing website root to
show the server's actual source label. Existing frontends can request membership
quotes after server activation too.

If activation pauses, rerun only its activation command to resume. Once pricing
configuration changes, do not rerun the code updater: its saved input fingerprint
intentionally detects that configuration change. If the initial code updater
stops on a different active release, preserve the output and installed service;
the base-release guard must not be bypassed.

## Price calculation and restart behavior

The server reads five minutes of historical pool state from a common block
finalized by both dRPC and Blast API, checks their complete histories match,
and computes a time-weighted average. USDT is converted to USD with the pinned
Ethereum Chainlink feed `0x3e7d1eab13ad0104d2750b8863b489d65364e32d`.
No new API key, exchange ticker or KoinDX pool is involved.

Policy version 3 explicitly checks the USDT-to-vKOIN purchase direction used by
Koin Vault, with a $10 USDT probe at every block. Live sell simulations returned
`NotEnoughLiquidity` even for small amounts; a membership purchase does not sell
vKOIN through this pool. No sell quote is fabricated. Older bidirectional and
signed-parity policies keep their original checks. Active liquidity, five-minute
price deviations, executable buy depth, stablecoin freshness and USD deviation,
and the existing $1,000 merchant purchase limit remain enforced. The merchant
reference uses one vKOIN per native KOIN for conversion; it does not attest bridge
backing or redemption. Price-policy-pinned desktop clients must accept the new
policy hash before purchasing; this release updates the server and Open Social.

Full verified history is saved atomically as a private service-owned file at
`/var/lib/kai-koin-prepaid/pricing/purchase-price.json`. A brief restart loads it
immediately without collecting a new five-minute window. Background checks run
at most once a minute; unchanged finalized anchors reuse their checked window.
When there is no usable cache, historical data can rebuild the window directly.
The read-only live test took about 36 seconds, rather than five minutes.

A transport outage can use an already verified window only until its original
market/USDT age limits expire. Restarts never renew those observation times.
The market anchor is limited to 30 minutes, the stablecoin round to 24 hours,
and signed purchase offers to 60 seconds. Invalid evidence, provider disagreement
or a detected reorg invalidates the stored window. A long outage pauses new
purchases; existing memberships and credits continue to work.

The updater preserves keys, balances, payment journals, provider configuration,
and image editing. Activation changes only `purchasePricing`, backs up the prior
configuration privately, and uses the existing graceful drain and process checks.
Neither operation restores old payment databases or signs a live purchase.

## Verification

Automated coverage includes restart reuse with RPC disabled, original timestamp
preservation, cache corruption/expiry/wrong-policy rejection, bounded outage
fallback, provider disagreement, common finalized anchors, read-only Ethereum
transport, old bidirectional policy behavior, signed credit purchase journals,
configuration activation and interrupted/retried installation. The mainnet live
check obtained matching finalized histories from both public RPCs, the actual
USDT buy quote and Chainlink round, and produced a validated price. No live
membership purchase was made and this development session did not install the
change on the production scheduler.
