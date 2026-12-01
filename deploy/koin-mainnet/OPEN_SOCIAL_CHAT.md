# Open Social mobile chat and automatic search

The newer [keyless search update](OPEN_SOCIAL_SEARCH.md) supersedes this rollout
and the Brave-key setup below. It includes these fixes and enables DuckDuckGo
search without a key or credit card, from either reviewed installed release.

This forward-only code update starts from installed release
`9a15c0719f95a6d47c6e88a0a5bd84e90a5a3c9f`. It preserves the runtime configuration,
KoinDX price policy, native model qualification, balances, membership grants and
payment journals. No contract deployment or payment is needed.

This also fixes `Settlement operation mismatch` when a successful membership
purchase clears its KOIN allowance using Proto3's omitted zero value. The observer
accepts both exact valid zero encodings, retaining every other operation and
finality check. Existing purchases recover on the next Account & membership
refresh (or pending confirmation); a second purchase is not required.

From a clean `codex/open-social-memberships` checkout at the reviewed release:

```bash
npm ci --include=dev --ignore-scripts
/usr/bin/node deploy/koin-mainnet/update-open-social-chat.js
```

The updater runs the release probes, stages the source, drains the service,
snapshots the stopped state, restarts and checks local/public capabilities. Use
system Node 22+ as root. Resume this same command if a temporary network check
interrupts it; do not restore an older payment journal. KoinDX needs a fresh
five-minute observation window after restart; existing credits remain usable.

For automatic web search, set one line in the existing protected environment
file **before** running the updater:

```text
BRAVE_SEARCH_API_KEY=your_actual_brave_search_api_key
```

Edit `/etc/kai-koin-prepaid/account.env` with `nano`, save with Ctrl+O then Enter,
and exit with Ctrl+X. Keep the existing settings and permissions. The key stays
on the server. Without a key, ordinary chat works and KAI is instructed to disclose
that it cannot verify current information. Public capabilities report `search`.

New clients send chat policy 2. Qualified native models decide whether to invoke
web search. Other models use a bounded intent router for current facts, research,
prices, news and source requests. Native searches allow one search and two billed
model responses per user message; ordinary native answers require one response.
Existing search budgets remain 20 per account and 1,000 globally per day by default.
Results and the server conversation are encrypted and frozen for retries. The
existing ledger always uses free, then membership, then purchased credits. A
cancel stops unfinished work; completed model work remains charged. Old pending
requests retain their original settings and IDs until recovered or cancelled.

Page departures cancel pending RPC reads. Background pricing and membership
reconciliation use background queue priority. Authentication still verifies live
account ownership; no stale ownership cache is used to grant access or credits.

If an account read still fails after updating, reproduce it once and inspect:

```bash
journalctl -u kai-koin-prepaid.service --since '10 minutes ago' --no-pager -g open_social_read_failed
```

These entries contain the failing stage and sanitized transport diagnostics,
without account contents, tokens, signatures, keys or RPC request bodies.

Website: build `VITE_OSP_NETWORK=mainnet node scripts/build.mjs apps/web` from the
matching Open Social checkout; publish `apps/web/dist` with Hostinger. The release
ZIP contains those files at its root. The nav is Feed / Friends / KAI / Messages /
Profile; Explore remains in More. Credit balances and purchase controls stay on
Account & membership. The mobile KAI header links there directly.
