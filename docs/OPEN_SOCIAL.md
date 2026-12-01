# Embedded Open Social KAI

`/open-social` adds a bearer-only, origin-restricted API to the existing credit
gateway. It is disabled until `KAI_OPEN_SOCIAL_CONFIG` points to a JSON file.
There is no new custodial wallet, credit currency, or API-key signup requirement.
The existing wallet-credit challenge proves the Open Social owner's key. Each
request also checks that key against the pinned Open Social identity contract.
Wallet-scoped sessions cannot administer other KAI wallets or account settings.

The prepared mainnet file is `deploy/koin-mainnet/open-social.json`. It pins
Open Social’s existing contracts and the user-selected sponsor treasury
`1knyv7SgkKVnhp4DLhtadWybetD1LCbv6`. Set `KAI_OPEN_SOCIAL_CONFIG` when deploying
the gateway; membership quotes remain unavailable until the matching contract
upgrade. Use the exact installed-release updater in
[`deploy/koin-mainnet/OPEN_SOCIAL.md`](../deploy/koin-mainnet/OPEN_SOCIAL.md).
Example configuration for another environment:

```json
{
  "chainId": "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==",
  "identity": "OPEN_SOCIAL_IDENTITY_CONTRACT",
  "membershipContract": "EXISTING_OPEN_SOCIAL_TOKEN_CONTRACT",
  "treasury": "OPEN_SOCIAL_MEMBERSHIP_TREASURY",
  "aiTreasury": "15CM9Qr4GKREDgqnyXJ8tckPj2biERTM1T",
  "quoteSigner": "1HdgLvVRbvrwnF547sbEbmSu5USTu7Gy1K",
  "origins": ["https://YOUR_OPEN_SOCIAL_ORIGIN"],
  "dailySearchLimit": 1000,
  "accountSearchLimit": 20
}
```

Use the existing runtime's verified price adapter and verifier signer. No new
private key should be put in browser configuration. Quotes are replayable by
intent and expire after at most five minutes. New quote issuance fails closed
if pricing/depth evidence is unavailable. Quote creation never grants credits.

## Membership accounting

Plans are fixed in `lib/open-social/plans.js` and the OSP contract. Monthly
equivalents are Silver 7/6/5.50/5 USD, Gold 9/8/7.50/7 USD, Diamond
11/10/9.50/9 USD for 1/3/6/12 months. They grant 1,000/3,000/5,000 credits each
calendar month. Annual plans allocate $1/$3/$5 monthly to KAI, leaving $4 monthly
for membership before other expenses. KOIN allocations are rounded up by at most
one atom in KAI's favor.

`membership_grants` lives in the existing prepaid SQLite recovery journal.
Unique source/purchase/period IDs prevent double grants. Monthly boundaries come
from the contract's immutable receipt, not client dates. Future monthly grants
become available lazily by timestamp; restarting or reopening a page cannot reset
spent amounts. There is no rollover. Purchased credits keep their original ledger.

Import requires an exact approval/purchase/cleanup transaction, its canonical
commitment, and an irreversible non-reverted receipt on the configured chain.
Submitted confirmations enter a durable rotating queue that continues after a
browser closes. Account recovery changes only entitlement ownership, preserving
spent amounts and existing grant-id holds. It never moves purchased credits.
Admission rechecks ownership for wallets with active/future membership grants.

Ordinary admission spends daily free, then membership, then purchased credits.
`maxPaid: "0"` allows membership while preventing bought-credit spending.
Legacy `freeOnly` still excludes membership and purchased credits; legacy
`paidFirst` remains compatible. Managed inference consumes the same bucket.
Community inference settles membership usage as sponsored usage, while keeping
it distinct from daily free allowances in the customer ledger and usage display.
Provision sufficient on-chain sponsor headroom for paid membership usage before
launch; existing caps still gate community settlement and are not silently raised.

## Search and optional linking

Set `BRAVE_SEARCH_API_KEY` only on the backend. Search calls a fixed HTTPS search
endpoint, does not fetch arbitrary result pages, and treats snippets as untrusted
context. Durable service/account daily budgets are separate from the inference
credit charge. Search results are encrypted and reused for retries so a repeated
chat request sees the same context and cannot incur a second inference debit.

Optional existing-account linking uses the current device-code approval flow.
Approval stays with the existing KAI account; balances are selected explicitly
and never merged, transferred or joined by email. Normal OSP access does not
invoke this flow. Memberships remain attached to the OSP payment identity.

## Validation and release

Run `node --test scripts/probe-open-social.js scripts/probe-membership-credits.js`
plus the existing prepaid, free-credit, priority, gateway, sponsored-settlement,
and settlement-outbox probes. The checked-in token/identity ABIs come from the
matching Open Social schema; update them together when the wire format changes.

Ship with the corresponding OSP `codex/kai-memberships` branch. Complete an
isolated-chain deployment/payment rehearsal before enabling mainnet purchases.
Activation requires the exact OSP treasury address, matching contract upgrade,
existing verified pricing, configured gateway origin, and operational signer.
No production deployment, purchase, or secret rotation is performed by this change.
