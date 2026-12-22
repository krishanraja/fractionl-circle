Status: A permissions migration for billing tables and functions is on main (`supabase/migrations/20261222013000_lock_billing_writes.sql`) and waits to be applied. Circle stays dormant; no product code changed.
Changed: **Billing permissions are written down and tested.** `src/test/billingGrants.test.ts` replays the migrations and fails if anyone but the server could write credits or subscriptions.
Next: Krish runs `supabase/migrations/20261222013000_lock_billing_writes.sql` in Circle's SQL editor. Done when it finishes without an error.
North Star check (2026-12-22): holds.
