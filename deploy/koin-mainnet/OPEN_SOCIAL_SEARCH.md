# Open Social keyless web search

KAI now defaults to DuckDuckGo HTML search, with Lite as a fallback for network
failures or unrecognized results. This follows the KAI Android app's provider
order. No API key, credit card, external account connection or environment-file
edit is required. If `BRAVE_SEARCH_API_KEY` is already configured, Brave remains
the first provider and keyless search is its fallback. Remove that optional line
before updating only if you want to stop using an existing Brave subscription.

These are public search pages, not a guaranteed search API. Throttles and challenge
pages stop search, with a one-minute cooldown; KAI reports unavailable evidence.
It never solves challenges or invents results. Retrieval is bounded to five
results, 2 MiB per response, five seconds per request and twelve seconds overall.
Only fixed HTTPS search endpoints are requested, without redirects or cookies.
Result links are citations and are not fetched. Query text goes to the search
provider; account tokens, private keys and conversation history do not.

The existing automatic search harness and encrypted retry context remain in use.
Search limits default to 20 per account and 1,000 globally per day. Search has no
separate credit debit; AI inference still uses free daily credits, then membership
credits, then purchased credits. Native search may need two model responses.

## Install on koinos-scheduler

Use a clean checkout of the reviewed `codex/open-social-memberships` release,
as root with system Node 22+:

```bash
npm ci --include=dev --ignore-scripts
/usr/bin/node deploy/koin-mainnet/update-open-social-search.js
```

The updater accepts either of these previously reviewed installed releases:

- `9a15c0719f95a6d47c6e88a0a5bd84e90a5a3c9f` (RPC recovery and KoinDX pricing).
- `a8a48bd863f6fbcc2bc4f7764aa97256403b68a3` (mobile chat support and membership encoding fix).

From the first release it also installs the automatic chat and membership
settlement correction. Existing successful purchases recover on refresh; do not
purchase the same membership again to recover credits. This update preserves
native model qualification, KoinDX settings, balances and payment journals.

The updater validates the installed release, runs its probes, stages production
dependencies, drains the process, snapshots stopped state, and checks local and
public capabilities after restarting. Resume the exact same command and checkout
after an interrupted update; do not restore older journals. Health verifies the
adapter is enabled, not DuckDuckGo's uptime. KoinDX needs its normal five-minute
observation window after restart before new purchase quotes are available.

No blockchain action or new website build is needed for this search update. The
previous mobile-chat website ZIP remains current. Public capabilities now include
`search: true` and `keylessSearchVersion: 1` without a Brave key.

To test a public search from the installed release without touching accounts or
billing journals:

```bash
cd "$(systemctl show kai-koin-prepaid.service --property=WorkingDirectory --value)"
/usr/bin/node -e 'new (require("./lib/open-social/search-providers").SearchProviders)().search("Koinos blockchain documentation").then(r=>console.log(JSON.stringify(r,null,2))).catch(()=>{console.error("Search unavailable from this server right now");process.exitCode=1;})'
```
