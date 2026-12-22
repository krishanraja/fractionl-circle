-- Only trusted server code may move credits or change a subscription.
--
-- 20260701130000_credits.sql revoked the credit functions from `public` alone.
-- Supabase also grants execute on every new function to `anon` and
-- `authenticated` by name, and those grants stayed. In production, two policies
-- named "Service role can manage ..." (in no migration) also applied to every
-- role. Together, anyone holding the public key could grant credits or rewrite
-- a subscription.
--
-- Changes permissions only: no row is read, written or removed. Safe to run twice.

-- 1. Credit functions: service_role only.
revoke all on function public.grant_credits(uuid, int, text, text, text) from public, anon, authenticated;
revoke all on function public.spend_credits(uuid, int, text, text) from public, anon, authenticated;
revoke all on function public.refund_credits(uuid, int, text, text) from public, anon, authenticated;
revoke all on function public.clawback_credits(text, text) from public, anon, authenticated;
grant execute on function public.grant_credits(uuid, int, text, text, text) to service_role;
grant execute on function public.spend_credits(uuid, int, text, text) to service_role;
grant execute on function public.refund_credits(uuid, int, text, text) to service_role;
grant execute on function public.clawback_credits(text, text) to service_role;

-- 2. Subscriptions: a user reads their own row. Checkout, the webhook and the
-- sign-up trigger write it; no browser code does.
drop policy if exists "Service role can manage subscriptions" on public.subscriptions;
create policy "Service role can manage subscriptions"
  on public.subscriptions for all to service_role using (true) with check (true);
drop policy if exists "Users can insert own subscription" on public.subscriptions;
drop policy if exists "Users can view own subscription" on public.subscriptions;
create policy "Users can view own subscription"
  on public.subscriptions for select using (auth.uid() = user_id);
revoke insert, update, delete, truncate on public.subscriptions from anon, authenticated;

-- 3. Usage: the own-row policies in 20260324000001 stay; the open one goes.
drop policy if exists "Service role can manage usage" on public.usage_tracking;
create policy "Service role can manage usage"
  on public.usage_tracking for all to service_role using (true) with check (true);
revoke insert, update, delete, truncate on public.usage_tracking from anon;

-- 4. increment_usage is called with the signed-in user's own token by the app
-- and by enrich-linkedin, so it stays open to them, for their own row only.
create or replace function public.increment_usage(
  p_user_id uuid,
  p_feature text,
  p_period_start timestamptz,
  p_period_end timestamptz
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'increment_usage: not your account' using errcode = '42501';
  end if;
  insert into usage_tracking (user_id, feature, count, period_start, period_end)
  values (p_user_id, p_feature, 1, p_period_start, p_period_end)
  on conflict (user_id, feature, period_start)
  do update set count = usage_tracking.count + 1;
end;
$$;
revoke all on function public.increment_usage(uuid, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.increment_usage(uuid, text, timestamptz, timestamptz) to authenticated, service_role;
