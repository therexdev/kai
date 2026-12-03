# FLUX catalog compatibility update

The authenticated Akash model listing observed on 2026-12-03 returns the existing
FLUX.2 klein 4B model and $0.014 request/base pricing. Its size factor now includes
`max: 6` and `default: "1024x1024"`. The image release expected `max: 4` without a
default, so its exact pricing-schema check marked the model unavailable.

The validator accepts both reviewed size descriptors. KAI still explicitly sends
1024x1024, four inference steps and one image. Unknown factors, changed rates,
higher request/base prices and duplicate model entries remain rejected. The
image price commitment stays at 17.5 credits. Text tariffs, membership accounting,
free-credit policy and purchased balances are unchanged.

## Install on koinos-scheduler

Use a clean, pinned checkout of this catalog-fix commit on `feat/akash-image-credits`.
Install the locked dependencies with `npm ci --include=dev --ignore-scripts`, then
run as root using system Node 22 or later:

```sh
/usr/bin/node deploy/koin-mainnet/update-image-catalog.js
systemctl is-active kai-koin-prepaid
```

This updater requires the active image release
`3f2057a9c25f0c47f432cb19a6800803ed48764c`. Unknown releases stop before production
is drained. Tests and source verification run before the service restart. The
existing updater stages immutable code, drains active requests, snapshots the
stopped state and verifies writer leases before starting the new release. It
does not restore old financial journals or rewrite keys/configuration. Re-run
from the same checkout if an interrupted update needs to resume.

The installation performs synthetic accounting and transport tests, not paid
inference. Its health checks confirm the service locally and publicly. In Open
Social, open KAI → Images and click Check again after the next model-catalog read
(normally within 30 seconds). A real generated image is the remaining live
provider/output check; it costs the displayed 17.5 credits.

No Open Social frontend, osp-chat, sponsor or accounts-service update is needed
for this backend correction. Open Social 0.9.5 already displays the image model
and refreshes its availability while KAI is open.

## Validation

The exact observed catalog reproduced the original unavailable result. With this
change, all 191 deployment checks pass, including the authenticated Open Social
image catalog, fixed request parameters, higher-price rejection, free/membership/
purchased-credit ordering, single-charge replay and guarded deployment recovery.
These are synthetic tests; no live paid generation was performed.
