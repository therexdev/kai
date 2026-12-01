# Complete replies and encrypted saved chats

Open Social now uses the selected model's configured maximum reply budget, reduced
only when needed to fit the remaining context. GPT OSS 120B currently has a
131,072-token context configuration and an 8,192-token maximum output budget in
KAI; the extra Open Social 1,024-token cap is removed. Input is sized with the
existing admission meter, including system instructions, tool schemas and search
results. Managed inference retains its conservative byte-based input reservation
estimate, rather than claiming that bytes are an exact tokenizer count. Its
prices, tariff commitments and native model qualifications are unchanged.

The old 64 KiB message envelope limit is raised to 1 MiB. Open Social permits up
to 252 history messages so its system/tool continuation still fits the protocol's
256-message maximum. The shared gateway allows a 2 MiB HTTP body only for Open
Social chat. Context-full requests fail without silently dropping history.
Per-step output limits are frozen before inference; old saved requests preserve
their original limits for idempotent recovery. The website renders Markdown
tables, headings, links and code, and provides Continue for a length-limited reply.

## Saved chat storage

The browser encrypts each completed chat with AES-256-GCM before syncing it to the
KAI server. HKDF keys bind the Open Social seed, network, identity contract, account,
owner, service origin and chat ID. These history decryption keys never leave the
device. The history API stores ciphertext, opaque IDs, revisions and timestamps.
It authenticates the existing Open Social wallet session and verifies live account
ownership on every request. It requires no separate KAI account connection.

Inference still processes the messages needed to answer a request; encrypted
history storage is not a claim of encrypted inference. Local drafts, credentials
and pending requests are not uploaded to history. Each device retains its encrypted
local copy. Completed chats sync after edits/replies, on focus/reconnection, every
30 seconds while visible, and through Saved chats → Sync. New devices use the same
Open Social recovery/account material to decrypt history.

Revision checks prevent silent overwrites. Conflicting edits retain both versions
and mark the local one as a device copy. Lost write acknowledgements recover by
content hash. Deletions leave tombstones so stale devices cannot resurrect an
unchanged chat. Pending/actively generating conversations remain protected until
their reply is recovered or cancelled. Each account may store 200 live chats,
up to 40 MiB of ciphertext, 3 MiB per chat, with at most 1,000 retained IDs including
tombstones. Storage limits keep local copies and return an explicit sync error.

## Server update

On koinos-scheduler, use a clean checkout at the reviewed commit, as root with
system Node 22+:

```bash
npm ci --include=dev --ignore-scripts
/usr/bin/node deploy/koin-mainnet/update-open-social-history.js
```

The updater accepts these reviewed installed releases:

- `9a15c0719f95a6d47c6e88a0a5bd84e90a5a3c9f`
- `a8a48bd863f6fbcc2bc4f7764aa97256403b68a3`
- `442c59742575cea658704aee9c460bf34cf9a878`

It includes the earlier membership encoding, keyless search and account recovery
fixes when needed. It runs probes, stages source, drains cleanly, snapshots stopped
state and verifies local/public capabilities. The added history table uses the
existing SQLite journal writer. It does not replace balances, grants, journals,
native qualification, KoinDX policy, or keys. Resume the same command and checkout
if interrupted; never restore older payment data. New KoinDX quotes need their
normal five-minute observation window after restarting.

Publish the accompanying Open Social website build through Hostinger. No chain
transaction or configuration edit is required. New capabilities are
`chatHistoryVersion: 1` and `chatLimitsVersion: 1`. A new website with an older
server retains chats locally and reports that sync needs the server update.
