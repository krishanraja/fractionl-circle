// Replays every migration's grants and policies in order and checks where they end
// up: credits and subscriptions may be written by service_role and nobody else.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'supabase/migrations');
const CLIENT_ROLES = ['public', 'anon', 'authenticated'];
const CREDIT_FUNCTIONS = ['grant_credits', 'spend_credits', 'refund_credits', 'clawback_credits'];

const statements = readdirSync(DIR)
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .flatMap((file) =>
    readFileSync(join(DIR, file), 'utf8')
      .replace(/--.*$/gm, '')
      .replace(/(\$\w*\$)[\s\S]*?\1/g, "''")
      .split(';')
      .map((s) => s.replace(/\s+/g, ' ').trim()),
  );

/** Who can execute `fn` once every migration has run. */
function executors(fn: string): string[] {
  const roles = new Set<string>();
  let created = false;
  for (const s of statements) {
    if (!created && new RegExp(`^create (or replace )?function (public\\.)?${fn}\\b`, 'i').test(s)) {
      created = true;
      // Postgres grants to public; Supabase's default privileges add the rest by name.
      [...CLIENT_ROLES, 'service_role'].forEach((r) => roles.add(r));
    }
    const m = s.match(new RegExp(`^(grant|revoke) .*on function (?:public\\.)?${fn}\\b.*\\) (?:to|from) (.+)$`, 'i'));
    if (!m) continue;
    for (const role of m[2].toLowerCase().split(',').map((r) => r.trim())) {
      if (m[1].toLowerCase() === 'grant') roles.add(role);
      else roles.delete(role);
    }
  }
  expect(created, `${fn} is created by a migration`).toBe(true);
  return [...roles];
}

/** Policies left on `table` once every migration has run. */
function policies(table: string): string[] {
  const live = new Map<string, string>();
  for (const s of statements) {
    const m = s.match(/^(create|drop) policy (?:if exists )?"([^"]+)" on (?:public\.)?(\w+)/i);
    if (!m || m[3].toLowerCase() !== table) continue;
    if (m[1].toLowerCase() === 'create') live.set(m[2], s);
    else live.delete(m[2]);
  }
  return [...live.values()];
}

const reachesClients = (policy: string) => !/ to service_role\b/i.test(policy);

describe('billing permissions', () => {
  it.each(CREDIT_FUNCTIONS)('%s can be run by service_role only', (fn) => {
    expect(executors(fn)).toEqual(['service_role']);
  });

  it('increment_usage is closed to people who are not signed in', () => {
    expect(executors('increment_usage').sort()).toEqual(['authenticated', 'service_role']);
  });

  it('nobody but service_role can write a subscription', () => {
    const open = policies('subscriptions').filter(reachesClients);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatch(/for select using \(auth\.uid\(\) = user_id\)/i);
  });

  it('usage rows are reachable by their owner only', () => {
    const open = policies('usage_tracking').filter(reachesClients);
    expect(open.length).toBeGreaterThan(0);
    open.forEach((policy) => expect(policy).toMatch(/auth\.uid\(\) = user_id/i));
  });
});
