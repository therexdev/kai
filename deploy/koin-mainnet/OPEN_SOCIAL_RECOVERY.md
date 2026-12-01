# Open Social account recovery and native KoinDX pricing

KAI and membership pages now share their account load in the frontend. The
backend overlaps chain pinning with ownership reads and reuses verified results
within one request, including the membership refresh performed by credit status.
Every new request still checks current ownership. RPC outages return retryable
HTTP 503 responses. Credit imports still require exact irreversible evidence.

Run the update as root on `koinos-scheduler`, using system Node 22 or newer:

```bash
git clone --single-branch --branch codex/open-social-memberships https://github.com/therexdev/kai.git /root/kai-open-social-recovery
cd /root/kai-open-social-recovery
npm ci --include=dev --ignore-scripts
/usr/bin/node deploy/koin-mainnet/update-open-social-recovery.js

cd "$(systemctl show kai-koin-prepaid.service --property=WorkingDirectory --value)" || exit
/usr/bin/node deploy/koin-mainnet/activate-koindx-pricing.js --enable-koindx
curl -fsS https://credits.koinosai.com/open-social/capabilities
```

The installed release must be `7889343069be6c34aafc055817850c0630c56308`, as
reported by the operator. The updater retains the existing drain, snapshot,
single-writer, configuration fingerprint, and restart checks. It preserves
financial journals, model settings, native qualifications, and purchase limits.
The capabilities response reports `accountLoadingVersion: 1` and
`koindxPricingVersion: 1` after the code update. Activation separately replaces
only `purchasePricing` in the installed runtime, after a live market read and a
private backup. It preserves ownership and permissions, drains normally, and
checks both local and public gateways after restarting. The configuration
activation can be rerun after interruption; do not rerun the code updater after
changing pricing because its saved configuration fingerprint intentionally differs.

Allow about five minutes after activation. `purchasePricing.source` should be
`koindx-vusdt-usd-reference`; `purchasePricing.state` changes from `warming` to
`ready` after the running service collects a complete valid window. Refresh
Open Social and request a new membership or credit quote. Existing signed
payments and credit balances retain their original confirmation path.

Both kinds of purchase use the same native KoinDX KOIN/vUSDT reference. The
registry `17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s` maps `koin` and vUSDT
`12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh` to pool
`1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN`. Both tokens have eight decimals. Registry,
pool, token identities, deployed code hashes and KOIN name resolution are
checked on every observation through the installed Koinos RPC fallback list.
This is not the older USDT pool or an Ethereum vKOIN market.

The commercial reference values 1 vUSDT at $1; it does not attest bridge backing
or redemption. The price is a five-minute time-weighted average of server
observations (not an on-chain cumulative TWAP, which this pool does not expose).
Observations are at least 30 seconds apart, gaps cannot exceed 90 seconds, and
quotes require an observation younger than 60 seconds, a chain head younger
than two minutes, a pool update younger than 24 hours, and at least 1,000 vUSDT
in the quote reserve. Current price may differ from the average by at most 5%.
Quotes expire within 60 seconds and never use an unavailable source's old price.
The $1,000 merchant purchase limit remains separate from pool liquidity: these
payments transfer KOIN to the configured treasuries, not through a pool swap.

For a read-only diagnostic from the installed release:

```bash
/usr/bin/node scripts/check-koindx-pricing.js /etc/kai-koin-prepaid/runtime.json
```

This prints public reserves and validation metadata only. A single observation
does not enable quotes; use the gateway capabilities to check its running window.

Upload the matching production frontend ZIP to Hostinger. This update requires
no blockchain deployment. Account loading and existing credit consumption
continue independently of purchase pricing. No Ethereum archive, Chainlink
feed, parity file or external KoinDX account is needed by the new reference.
