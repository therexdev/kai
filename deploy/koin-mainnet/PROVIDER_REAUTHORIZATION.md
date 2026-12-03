# Provider authorization renewal maintenance

A device keeps its device ID when its earning authorization is renewed. Older
code can defer fresh checks because the prior authorization has an unexpired
qualification, although admission correctly rejects that earlier authorization.
The resulting provider stays at “Network approval needed”.

The fix schedules fresh signed readiness checks for the current authorization.
Both checks must pass before that authorization qualifies. Existing evidence is
retained; an earlier passing result is never reassigned to a new authorization.
KAI Core 0.7.43 already supports these checks.

## Apply on the existing scheduler

Use the immutable commit and staging command from the release handoff, install
its dependencies with `npm ci --omit=dev --ignore-scripts`, then run as root:

```bash
/usr/bin/node deploy/koin-mainnet/apply-provider-reauthorization.js
```

This maintenance command reads the active systemd WorkingDirectory and checks
the exact original qualification-file SHA-256. It can therefore retain newer
installed features without deploying an older complete checkout. An unknown
qualification implementation, changed unit/configuration, or conflicting
updater stops preparation before the service is signaled.

The command runs isolated provider and deployment regressions, checks that the
service account can read the installed code, and saves the original source in
`/root/kai-provider-authorization-code-*`. A private maintenance receipt records
the source hashes and process transition. Only the installed
`lib/koin-network/provider-qualification.js` is replaced. The systemd unit,
runtime settings, credentials, account/payment databases, reward records and
qualification evidence remain in their existing locations.

The original process receives SIGTERM and drains its work normally. Source
replacement requires a verified clean exit and no remaining provider/shadow
writers. The command never sends a forced kill signal or starts an older
financial writer. It preserves source ownership and permissions, starts the
existing service, and verifies fresh heartbeat and capabilities through both
loopback and public HTTPS.

If interrupted, keep the staging directory, backup and receipt and repeat the
same command. It resumes from the recorded boundary. A failure of public
readiness leaves the patched process running for an exact retry; current
financial records are never replaced with earlier copies.

After success, leave Earn enabled on the affected computer while its fresh
checks run. Verify that the newly recorded unexpired qualification matches the
current device authorization and that the app reports the model ready.
