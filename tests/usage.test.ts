import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reserveGemini, usageResponse } from '@/lib/server-usage';
import { nextMonth } from '@/lib/usage';
import { POST as answer } from '@/app/api/answer/route';
import { POST as extract } from '@/app/api/extract/route';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  GoogleGenAI: class { models = { generateContentStream: generate }; },
}));
function request(headers: Record<string, string> = {}, body: object = {}) {
  return new Request('http://localhost/api/answer', { method: 'POST', headers, body: JSON.stringify(body) });
}
async function usage() { return (await usageResponse(request())).json(); }

beforeEach(() => {
  vi.stubEnv('GEMINI_API_KEY', 'server-test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('SUPABASE_SECRET_KEY', '');
  vi.stubEnv('ROCKET_GUEST_CREDITS', '2');
  vi.stubEnv('ROCKET_SHARED_CREDITS', '100');
  vi.stubEnv('ROCKET_REQUIRE_CLOUD_METER', 'false');
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'rocketUsage');
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('counts each provider attempt, including retries, and stops at the cap', async () => {
  generate.mockRejectedValue(new Error('503'));
  const response = await answer(request({}, { question: 'Explain Redis' }));
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBeTruthy();
  expect(generate).toHaveBeenCalledTimes(2);
  expect(await usage()).toMatchObject({ used: 2, counts: { answer: 2 }, blocked: 'account' });
});

it('rejects oversized reservations without spending and honors personal keys', async () => {
  const denied = await reserveGemini(request(), 'live') as Response;
  expect(denied.status).toBe(429);
  expect(await reserveGemini(request({ 'x-gemini-key': 'mine' }), 'live')).toBe('mine');
  expect((await usage()).used).toBe(0);
  expect(await reserveGemini(request(), 'mock')).toBe('server-test');
  expect((await usage()).used).toBe(2);
});

it('does not charge rejected input or local text extraction', async () => {
  expect((await answer(request())).status).toBe(400);
  expect((await extract(request({}, { base64: 'YQ==', mimeType: 'text/plain' }))).status).toBe(200);
  expect((await usage()).used).toBe(0);
});

it('does not downgrade to a local meter when cloud enforcement is required', async () => {
  vi.stubEnv('ROCKET_REQUIRE_CLOUD_METER', 'true');
  expect((await reserveGemini(request(), 'answer') as Response).status).toBe(503);
  expect((await usageResponse(request())).status).toBe(503);
});

it('uses UTC resets across year boundaries', () => {
  expect(nextMonth(new Date('2026-12-31T23:59:59Z'))).toBe('2027-01-01T00:00:00.000Z');
});

it('resolves cloud identity from the verified token and ignores client plan claims', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://mock.supabase.co');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'test-private');
  const calls: string[] = [];
  const server = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
    calls.push(String(url));
    if (String(url).endsWith('/auth/v1/user')) {
      return Response.json({ id: 'verified-user', email: 'test@example.com' });
    }
    const body = JSON.parse(String(options?.body));
    expect(body).toMatchObject({ account_id: 'verified-user', feature: 'answer', cost: 1 });
    return Response.json({ plan: 'free', blocked: null });
  });
  vi.stubGlobal('fetch', server);
  try {
    expect(await reserveGemini(request({ authorization: 'Bearer mock', 'x-plan': 'pro' },
      { account_id: 'forged' }), 'answer')).toBe('server-test');
    expect(calls[1]).toContain('/rpc/rocket_meter');
  } finally { vi.unstubAllGlobals(); }
});
