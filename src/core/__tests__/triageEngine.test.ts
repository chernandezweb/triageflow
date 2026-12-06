import { describe, expect, it } from 'vitest';
import {
  parseJsonFromModelText,
  runHeuristicTriage,
  validateTriageCandidate,
} from '../triageEngine';

describe('triageEngine validation & fallback', () => {
  it('validates well-formed structured LLM JSON and computes SLA minutes', () => {
    const valid = validateTriageCandidate(
      {
        severity: 'P0',
        category: 'auth_sso',
        confidence: 0.94,
        summary: 'SSO outage blocking broker logins',
        rootCauseHypothesis: 'Expired SAML certificate',
        recommendedAction: 'Rotate IdP cert immediately',
        draftReply: 'We are investigating the SSO issue urgently.',
        tags: ['sso', 'p0'],
      },
      { engine: 'gemini-live', model: 'gemini-2.5-flash', latencyMs: 620 },
    );

    expect(valid).not.toBeNull();
    expect(valid?.slaMinutes).toBe(15);
    expect(valid?.engine).toBe('gemini-live');
  });

  it('rejects malformed or out-of-schema LLM JSON so callers can safely fall back', () => {
    expect(
      validateTriageCandidate(
        { severity: 'CRITICAL', category: 'auth_sso', summary: 'x' },
        { engine: 'gemini-live', model: 'gemini-2.5-flash', latencyMs: 200 },
      ),
    ).toBeNull();
    expect(
      validateTriageCandidate(null, { engine: 'gemini-live', model: 'gemini-2.5-flash', latencyMs: 200 }),
    ).toBeNull();
  });

  it('extracts JSON wrapped in markdown fences', () => {
    const parsed = parseJsonFromModelText('```json\n{"severity":"P1","ok":true}\n```') as {
      severity?: string;
    };
    expect(parsed?.severity).toBe('P1');
  });

  it('classifies critical SSO and billing incidents deterministically in fallback mode', () => {
    const sso = runHeuristicTriage(
      'SAML SSO loop in production',
      'Users cannot log in after renewal',
      'Northstar',
    );
    expect(sso.severity).toBe('P0');
    expect(sso.category).toBe('auth_sso');

    const billing = runHeuristicTriage(
      'Double-charge on Stripe invoice',
      'Customer billed twice after retry',
      'Atelier',
    );
    expect(billing.severity).toBe('P0');
    expect(billing.category).toBe('billing');
  });
});
