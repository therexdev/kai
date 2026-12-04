# RPC recovery for parallel account reads

After an RPC endpoint's cooldown expires, only one complete recovery attempt is
allowed. Previously, other reads in the same parallel verification group saw
that probe as a failed endpoint. Once both endpoints had a probe, another sibling
failed immediately and the group's cancellation aborted both recovery probes.
Their aborted attempts restarted cooldown, even with healthy RPC servers.

Reads belonging to the same trusted group now wait for its recovery probe. The
wait uses the existing attempt deadline, cancellation signal and queue limits,
with one queue position reserved for the probe to finish. A successful full
probe resumes siblings through normal pacing; a failed probe releases them to
the existing pinned fallback. Unrelated callers still fail over immediately.

The update keeps two active sockets per endpoint, adaptive request pacing,
Retry-After, fresh chain verification, cancellation until physical socket close,
and the single-attempt rule for transaction broadcasts. It does not cache account
ownership, accept partial membership evidence, or change credits or prices.

## Deployment

Install from a clean checkout based on daily allowance release
`76985c35484f01d5fd8c8fffdf34f75ca1ae3093`:

```sh
npm ci --include=dev --ignore-scripts
sudo /usr/bin/node deploy/koin-mainnet/update-rpc-recovery-queue.js
```

The existing guarded updater runs isolated tests and a read-only live contract
probe, drains the service normally, snapshots stopped state, installs code, and
verifies loopback and public health. No runtime configuration or ledger is
rewritten. The approved 100 credits/account/day and 4,000 total/day remain.

After success, `/health` must report `rpcRecoveryQueueVersion: 1` and
`freeAllowance.accountDailyCredits: 100`. Refresh Membership & credits and check
that account ownership loads. Public health alone cannot verify a signed-in
account request. A real upstream outage can still require waiting for recovery.
