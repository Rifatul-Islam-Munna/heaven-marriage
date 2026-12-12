Existing Premium and connection purchases
=========================================

Admin button for existing Premium members
----------------------------------------

In Admin → Premium, use **Fix existing Premium phone unlocks**. Set the total
allowance (for example, 3), preview the members, then apply the displayed changes.
This is an explicit administrator upgrade of existing terms. The original paid
receipt is preserved. It differs from automatic recovery, which only restores
what the original term promised.

Previously granted and spent Premium credits, legacy unlocks and compensating
manual wallet grants count toward the total. Extra purchased packages remain
separate. An account that already received 3 credits does not receive another 3.
Each batch contains up to 100 members; use **Preview next 100 members** to continue.
Changed, ambiguous, paused, refunded and expired accounts are skipped or listed
for review. Apply retries cannot duplicate credits.

For future purchases, set **Included wallet connections** to 3 and save Premium
service. **Team-assisted connections** does not grant phone-number unlock credits.

Automatic recovery
------------------

After deployment, account reads, dashboard connection reads and profile unlocks
recover provably missing entitlements. Existing Premium flags without a service
term remain valid; recovery does not impose an expiry on these legacy members.

Recovery uses the original paid order snapshot or saved admin Premium term.
It preserves service progress, notes, existing unlocks, spent credits and original
expiry. Refunded, paused and explicitly deactivated memberships stay unchanged.
Consumed grants never refill. Each repair and its credit delta are stored atomically
in the member's connection adjustment history with a deduplication marker.

Run from `backend` with repository dependencies installed. `MONGODB_URL` from the
deployment environment takes precedence over `.env`. The script does not build
or start the application.

Read-only preview across existing buyers:

```powershell
npm run repair:memberships
```

Apply the same recovery rules across the deployment database:

```powershell
npm run repair:memberships -- --apply
```

Optional single member: append `--member=<MongoDB user ID>` to either command.
Results contain member IDs, purchase references, proposed/applied credit deltas
and review reasons. The final JSON line contains counts. Repeat runs are safe.

Records with missing original snapshots, unallocated balances, legacy spending or
manual wallet corrections require review. These records are left unchanged to
avoid granting already spent or compensated credits. Compare each review record
with its original receipt and adjustment history, then use the existing audited
connection balance controls for any confirmed correction. Current package pricing
must not be used to guess an older buyer's purchased allowance.

This recovery only handles purchases already recorded as paid. Pending online
payments still require provider verification through the existing payment flow.
