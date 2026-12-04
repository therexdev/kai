# Daily free KAI credits

Approved settings for the existing credits service:

| Limit | Previous | New |
| --- | ---: | ---: |
| Per account, per UTC day | 7.5 credits | 100 credits |
| Shared across all accounts, per UTC day | 300 credits | 4,000 credits |
| Per connection, per UTC day | 22.5 credits | 4,000 credits |

One credit is $0.001 of usage value. The total daily ceiling is $4 of credit
value. Hosting and API expenses are separate from that face value. The
connection ceiling matches the shared ceiling because the existing service
conservatively groups connections behind its reverse proxy. Per-account and
shared limits still apply. Unused daily credits expire at 00:00 UTC.

The change applies to the KAI credits service shared by Open Social and other
clients. Hosted text and image models can use the increased allowance. Existing
community-provider contract ceilings remain authoritative: an observed lower
on-chain ceiling limits community requests without disabling hosted free usage
or admitting community work above those ceilings. No contract is changed.

Policy version 2 raises existing grants during their next balance/admission
check. Today's spending and holds are retained: someone who has already used
7.5 credits gets 92.5 remaining, subject to shared limits. Repeated refreshes or
restarts do not reset spending. A later lower policy restricts new requests;
already-authorized replies can still complete.

## Apply on koinos-scheduler

Use a fresh, clean checkout of this exact reviewed release. Install dependencies
with `npm ci --include=dev --ignore-scripts`, then run:

```sh
sudo /usr/bin/node deploy/koin-mainnet/update-daily-free-credits.js
```

The installed base must be saved-images release
`23f65a1bf02f075811e93309e170483216f240de`. The installer first stages and verifies
the code, drains normally and snapshots the stopped state using the existing
updater. It then makes a private configuration backup, changes only the four
approved free-policy fields, and drains/restarts to load them. This involves two
normal restarts. It preserves keys, prices, eligibility, concurrency, purchases,
membership balances and payment journals. No paid image or chat is generated.

If interrupted, retain the checkout, deployment plan and current data; resume
the same command. Do not roll back old account databases or delete writer locks.
Unknown initial limits or service layouts stop for review.

Verify `freeAllowance.accountDailyCredits` is `100` and
`freeAllowance.policyVersion` is `2` at both the local `/health` endpoint on port
3109 and `https://credits.koinosai.com/health`. The installer also checks the
exact policy hash so a matching per-account display alone cannot conceal a
different total budget. Refresh KAI to obtain the current balance.
