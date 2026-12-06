import { describe, expect, it, vi } from 'vitest';
import { verifyTurnstileToken } from '../turnstile';

function mockFetch(status: number, body: unknown): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  ) as unknown as typeof fetch;
}

describe('verifyTurnstileToken', () => {
  const base = {
    secret: 'test-secret',
    expectedAction: 'run_triage',
    expectedHostnames: ['triageflow-console.netlify.app'],
    remoteIp: '203.0.113.10',
  };

  it('passes when siteverify returns success with matching action and hostname', async () => {
    const fetchImpl = mockFetch(200, {
      success: true,
      action: 'run_triage',
      hostname: 'triageflow-console.netlify.app',
    });
    expect(await verifyTurnstileToken({ ...base, token: 'valid-token', fetchImpl })).toEqual({ ok: true });
  });

  it('rejects empty or oversized tokens without calling Cloudflare', async () => {
    const fetchImpl = mockFetch(200, { success: true });
    expect((await verifyTurnstileToken({ ...base, token: '', fetchImpl })).ok).toBe(false);
    expect((await verifyTurnstileToken({ ...base, token: 'x'.repeat(2049), fetchImpl })).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects action or hostname mismatch', async () => {
    const badAction = mockFetch(200, {
      success: true,
      action: 'other',
      hostname: 'triageflow-console.netlify.app',
    });
    expect((await verifyTurnstileToken({ ...base, token: 'tok', fetchImpl: badAction })).ok).toBe(false);

    const badHost = mockFetch(200, {
      success: true,
      action: 'run_triage',
      hostname: 'evil.example.com',
    });
    expect((await verifyTurnstileToken({ ...base, token: 'tok', fetchImpl: badHost })).ok).toBe(false);
  });

  it('fails closed on network error', async () => {
    const errFetch = vi.fn(async () => {
      throw new Error('timeout');
    }) as unknown as typeof fetch;
    expect((await verifyTurnstileToken({ ...base, token: 'tok', fetchImpl: errFetch })).ok).toBe(false);
  });
});
