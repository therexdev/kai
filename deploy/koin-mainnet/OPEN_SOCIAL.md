# Open Social gateway rollout

The operator reported `kai-koin-prepaid.service` running from
`/opt/kai-koin-prepaid/releases/a7cf99f42cc853255d295cba19ccb609cd884ba6`.
This updater accepts that exact release and its own resumable target. It preserves
the installed native-model qualification, $1,000 purchase limit and price checks.
It does not rotate secrets, replace runtime settings, migrate purchased balances
or deploy any KAI blockchain contract.

Run as root on `koinos-scheduler` using system Node 22 or newer. Clone
`codex/open-social-memberships` and pin the reviewed commit provided with the
release. Then, from that clean checkout:

```sh
npm ci --include=dev --ignore-scripts
install -o kai-koin-prepaid -g kai-koin-prepaid -m 0600 \
  deploy/koin-mainnet/open-social.json /etc/kai-koin-prepaid/open-social.json
nano /etc/kai-koin-prepaid/account.env
```

The checkout needs development dependencies for the updater's browser-DOM tests.
The staged production release still installs runtime dependencies only.

Add exactly one line while retaining the existing entries:

```ini
KAI_OPEN_SOCIAL_CONFIG=/etc/kai-koin-prepaid/open-social.json
```

For web search, add `BRAVE_SEARCH_API_KEY` to the same protected environment file.
Enter the value locally; do not send it in chat or commit it. Without the key,
chat works and search is disabled. Preserve the existing file owner and mode.

```sh
/usr/bin/node deploy/koin-mainnet/update-open-social.js
curl -fsS https://credits.koinosai.com/health
curl -fsS -H 'Origin: https://opensocial.online' \
  https://credits.koinosai.com/open-social/capabilities
```

The updater verifies the exact changed-file set, probes, existing runtime identity,
native qualification and purchase limit. It drains normally, makes a consistent
stopped-service snapshot, retains journals and recovery anchors, switches code,
then checks both local/public health and Open Social CORS capabilities. There is
no forced-kill deadline or automatic rollback of financial data. If interrupted,
keep its deployment plan and rerun the same command from the same checkout.
If it reports a different installed release or a configuration change, preserve
that state and investigate the reported mismatch before retrying.

This makes embedded chat available. Membership purchases still wait for the
matching Open Social token upgrade. Use that repository's
`scripts/activate-memberships.ts`: simulate first, then `--execute` using the
original `OSP_MAINNET_CONTRACT_SEED` and `KOINOS_MAINNET_DEPLOYER_WIF`. It upgrades
the existing token address, records the verified manifest, and keeps the OSAT
reserve separate. Rebuild and publish Open Social from that updated manifest.

Before enabling public purchases, complete an isolated-chain payment/finality
rehearsal and confirm KAI's existing sponsor funding/caps can cover membership
inference. After launch, test free chat, one Silver purchase, its two treasury
allocations, irreversible credit activation, its checkmark and one billed reply.
Memberships are prepaid: monthly grants expire monthly; renewals/tier changes queue
after paid time; bought credits remain separate; no recurring charge is created.
