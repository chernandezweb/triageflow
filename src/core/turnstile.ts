export interface TurnstileVerifyInput {
  token: unknown;
  secret: string;
  expectedAction: string;
  expectedHostnames: string[];
  remoteIp?: string | null;
  fetchImpl?: typeof fetch;
}

export interface TurnstileVerifyResult {
  ok: boolean;
  reason?: string;
}

interface SiteverifyResponse {
  success?: boolean;
  action?: string;
  hostname?: string;
}

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const MAX_TOKEN_LENGTH = 2048;

export async function verifyTurnstileToken(
  input: TurnstileVerifyInput,
): Promise<TurnstileVerifyResult> {
  const allowedHosts = new Set(
    input.expectedHostnames.map((h) => h.trim().toLowerCase()).filter(Boolean),
  );

  if (
    typeof input.token !== 'string' ||
    input.token.length === 0 ||
    input.token.length > MAX_TOKEN_LENGTH
  ) {
    return { ok: false, reason: 'Missing or invalid Turnstile token' };
  }

  if (!input.secret || allowedHosts.size === 0) {
    return { ok: false, reason: 'Turnstile server configuration incomplete' };
  }

  const form = new URLSearchParams({
    secret: input.secret,
    response: input.token,
  });
  if (input.remoteIp) form.set('remoteip', input.remoteIp);

  const doFetch = input.fetchImpl ?? fetch;

  let data: SiteverifyResponse;
  try {
    const res = await doFetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: form,
    });
    if (!res.ok) return { ok: false, reason: `Turnstile siteverify HTTP ${res.status}` };
    data = (await res.json()) as SiteverifyResponse;
  } catch {
    return { ok: false, reason: 'Turnstile verification unavailable' };
  }

  if (!data.success) return { ok: false, reason: 'Turnstile verification rejected' };
  if (data.action !== input.expectedAction) return { ok: false, reason: 'Turnstile action mismatch' };
  if (!allowedHosts.has((data.hostname ?? '').toLowerCase())) {
    return { ok: false, reason: 'Turnstile hostname not allowed' };
  }

  return { ok: true };
}
