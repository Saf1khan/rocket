import { createClient } from '@supabase/supabase-js';
import { creditCosts, nextMonth, type Feature, type Usage } from './usage';

function limit(raw: string | undefined, fallback: number) {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 2147483647) throw new Error('Invalid credit limit');
  return value;
}

function allowances() {
  return {
    guest: limit(process.env.ROCKET_GUEST_CREDITS, 100),
    free: limit(process.env.ROCKET_FREE_CREDITS, 300),
    pro: limit(process.env.ROCKET_PRO_CREDITS, 3000),
    shared: limit(process.env.ROCKET_SHARED_CREDITS, 10000),
  };
}

const local = globalThis as typeof globalThis & { rocketUsage?: Usage };

async function meter(request: Request, feature?: Feature): Promise<Usage | Response> {
  const cost = feature ? creditCosts[feature] : 0;
  const limits = allowances();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  const authorization = request.headers.get('authorization');
  if (!url && !secret && !authorization && process.env.ROCKET_REQUIRE_CLOUD_METER !== 'true') {
    // Standalone mode only. All visitors share the current server process.
    const resets = nextMonth(new Date());
    if (local.rocketUsage?.resets !== resets) {
      local.rocketUsage = { plan: 'guest', storage: 'instance', expires: null, resets,
        used: 0, limit: limits.guest, counts: {}, blocked: null };
    }
    const row = local.rocketUsage;
    row.limit = limits.guest;
    row.blocked = row.used + Math.max(1, cost) > limits.guest ? 'account'
      : row.used + Math.max(1, cost) > limits.shared ? 'shared' : null;
    if (feature && !row.blocked) {
      row.used += cost;
      row.counts[feature] = (row.counts[feature] ?? 0) + 1;
    }
    return { ...row, counts: { ...row.counts } };
  }
  if (!url || !secret) throw new Error('Cloud metering configuration missing');
  const db = createClient(url, secret, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  let account: string | null = null;
  if (authorization) {
    const token = /^Bearer (\S+)$/i.exec(authorization)?.[1];
    const user = token ? (await db.auth.getUser(token)).data.user : null;
    if (!user) return Response.json({ error: 'Sign in again to use your plan.' }, { status: 401 });
    account = user.id;
  }
  const { data, error } = await db.rpc('rocket_meter', {
    account_id: account, feature: feature ?? null, cost, limits,
  }).abortSignal(request.signal);
  if (error || !data || !Object.hasOwn(data, 'blocked')) throw new Error('Usage unavailable');
  return data as Usage;
}

function unavailable() {
  return Response.json({ error: 'Usage service unavailable. Retry later or use your own Gemini key.' }, { status: 503 });
}

export async function usageResponse(request: Request) {
  try {
    const usage = await meter(request);
    const { guest, free, pro } = allowances();
    return usage instanceof Response ? usage :
      Response.json({ ...usage, plans: { guest, free, pro } }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch { return unavailable(); }
}

// Reserve immediately before a provider attempt. Never retry a personal key on Rocket's account.
export async function reserveGemini(request: Request, feature: Feature): Promise<string | Response> {
  const personal = request.headers.get('x-gemini-key')?.trim();
  const shared = process.env.GEMINI_API_KEY?.trim();
  if (personal && personal !== shared) return personal;
  if (!shared) return Response.json({ error: 'Configure a Gemini API key.' }, { status: 503 });
  try {
    const usage = await meter(request, feature);
    if (usage instanceof Response) return usage;
    if (!usage.blocked) return shared;
    const scope = usage.blocked === 'shared' ? 'Server' : usage.plan === 'guest' ? 'Guest pool' : 'Plan';
    return Response.json({
      code: 'CREDIT_LIMIT',
      error: `${scope} limit reached. This requires ${creditCosts[feature]} credits. Use a personal key or wait for the monthly reset.`,
    }, { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil((Date.parse(usage.resets) - Date.now()) / 1000))) } });
  } catch { return unavailable(); }
}
