# Embedded agent and credit integration

Open Social owns membership pricing, membership quote signing, its membership UI,
paid-member social sponsorship, social contracts, login, ordinary chats, media,
feed and infrastructure. Its independent membership service and private key live
in `therexdev/Open-Social-Protocol/apps/members`, deployed on the Open Social VPS.

This KAI backend provides only the embedded AI agent, model/image inference,
agent-specific saved conversations/images, credit balances/purchases, optional
existing KAI account linking, and included-credit receipt verification.
`/open-social/membership/quote` is retired (HTTP 410). No code here prices or
signs Open Social membership offers, and membership plan prices are not defined
in KAI production code. Native KAI credit pricing and verifier policy are unchanged.

## Authentication and account boundaries

The origin-restricted `/open-social` agent API uses a scoped wallet-credit
session. Each request verifies the Open Social account owner against the pinned
identity contract. That proof authorizes agent/credit access; it is not an Open
Social login or membership-service session. Open Social's membership API uses its
own domain-bound challenge and session purpose. Neither session can substitute
for the other. Normal Open Social login/recovery stays in Open Social.

Optional account linking uses the existing device approval flow. KAI account
approval stays in KAI; balances are selected explicitly and never joined by email
or merged. Unlinking does not delete or transfer previously purchased credits.

## Included-credit verification

KAI reads immutable Open Social membership receipts to import the approved AI
credit products. It requires the exact KOIN approval/purchase/cleanup transaction,
a canonical irreversible non-reverted receipt, the correct contract/account and
one of the approved monthly credit entitlements. The public Open Social contract
owns its signer; rotating that signer does not require a KAI private key or a
KAI native purchase-policy update. An older adapter configuration's quoteSigner
field is ignored legacy metadata, not active signing authority.

The durable membership grant IDs, spent amounts, monthly boundaries, outstanding
usage holds, credit balances and financial recovery witnesses remain unchanged.
Ownership recovery reassigns only verified entitlements while preserving spent
amounts. The rotating confirmation queue survives restarts. Grant import never
uses an HTTP-provided credit amount, unconfirmed payment or client clock.

Standalone KAI credit purchases still use KAI's signed quote and credit contract;
they are part of the permitted credit integration, separate from Open Social
membership quotes. Payment confirmation and included-credit accounting continue
to work for past Open Social purchases after signer rotation.

## Agent state and data

Encrypted saved AI conversations and generated-image gallery data are agent
features, separate from ordinary Open Social chats and social media storage.
Completed conversations are browser-encrypted; this backend has no history
plaintext key. Generated images/prompts are available to inference and encrypted
at rest using the existing AI storage key. Metadata is scoped to the verified
Open Social chain, identity contract, account and current owner. Drafts, wallet
secrets, authorization tokens and uncertain payments are never synced as chats.

The cleanup preserves all existing agent data and financial databases. It does
not migrate these tables, discard encrypted payloads, restore older balances or
replay generation requests. Public social posts, ordinary chats and login data
are not stored by this integration.

See `deploy/koin-mainnet/PROJECT_BOUNDARY_CLEANUP.md` for the one-time removal of
the misplaced membership issuer before the coordinated Open Social cutover.
