import type { Severity, TicketCategory, TriageAnalysis, TriageEngineMode } from './types';

export interface RawTriageCandidate {
  severity?: unknown;
  category?: unknown;
  confidence?: unknown;
  summary?: unknown;
  rootCauseHypothesis?: unknown;
  recommendedAction?: unknown;
  draftReply?: unknown;
  tags?: unknown;
}

const VALID_SEVERITIES = new Set<Severity>(['P0', 'P1', 'P2', 'P3']);
const VALID_CATEGORIES = new Set<TicketCategory>([
  'auth_sso',
  'billing',
  'performance',
  'security',
  'bug',
  'feature',
]);

export const SLA_BY_SEVERITY: Record<Severity, number> = {
  P0: 15,
  P1: 60,
  P2: 240,
  P3: 1440,
};

/**
 * Strict schema validator for LLM JSON outputs.
 * Rejects malformed or out-of-range payloads so callers can safely fall back.
 */
export function validateTriageCandidate(
  candidate: unknown,
  meta: { engine: TriageEngineMode; model: string; latencyMs: number },
): TriageAnalysis | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const c = candidate as RawTriageCandidate;

  if (typeof c.severity !== 'string' || !VALID_SEVERITIES.has(c.severity as Severity)) {
    return null;
  }
  if (typeof c.category !== 'string' || !VALID_CATEGORIES.has(c.category as TicketCategory)) {
    return null;
  }

  const summary = typeof c.summary === 'string' ? c.summary.trim() : '';
  const rootCauseHypothesis =
    typeof c.rootCauseHypothesis === 'string' ? c.rootCauseHypothesis.trim() : '';
  const recommendedAction =
    typeof c.recommendedAction === 'string' ? c.recommendedAction.trim() : '';
  const draftReply = typeof c.draftReply === 'string' ? c.draftReply.trim() : '';

  if (!summary || !rootCauseHypothesis || !recommendedAction || !draftReply) {
    return null;
  }

  const rawConf = typeof c.confidence === 'number' ? c.confidence : 0.85;
  const confidence = Math.max(0.1, Math.min(0.99, Number(rawConf.toFixed(2))));

  const tags = Array.isArray(c.tags)
    ? c.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 5)
    : [];

  const severity = c.severity as Severity;
  return {
    severity,
    category: c.category as TicketCategory,
    confidence,
    slaMinutes: SLA_BY_SEVERITY[severity],
    summary,
    rootCauseHypothesis,
    recommendedAction,
    draftReply,
    tags,
    engine: meta.engine,
    model: meta.model,
    latencyMs: Math.max(1, Math.round(meta.latencyMs)),
    triagedAt: new Date().toISOString(),
  };
}

/**
 * Deterministic fallback classifier & response drafter.
 * Runs automatically when no LLM key is configured or if the upstream model fails/returns invalid JSON.
 */
export function runHeuristicTriage(
  title: string,
  description: string,
  customerOrg: string,
  latencyMs = 45,
): TriageAnalysis {
  const text = `${title} ${description}`.toLowerCase();

  let category: TicketCategory = 'bug';
  if (/\b(saml|sso|oauth|login|jwt|token|401|403|sign[- ]?in)\b/.test(text)) {
    category = 'auth_sso';
  } else if (/\b(security|breach|xss|ssrf|csrf|leak|unauthorized|cve|vulnerability)\b/.test(text)) {
    category = 'security';
  } else if (/\b(stripe|invoice|billing|double[- ]?charge|payment|refund|charge|subscription)\b/.test(text)) {
    category = 'billing';
  } else if (/\b(timeout|timing out|latency|slow|503|504|outage|down|concurrent|spike|memory|cpu)\b/.test(text)) {
    category = 'performance';
  } else if (/\b(feature|request|enhancement|dark mode|roadmap|would love)\b/.test(text)) {
    category = 'feature';
  }

  let severity: Severity = 'P2';
  if (/\b(outage|down|all users|production|breach|double[- ]?charge|cannot log in|sso loop|503|504)\b/.test(text)) {
    severity = 'P0';
  } else if (/\b(timeout|timing out|blocking|urgent|broken|payment|failed|security|401|403)\b/.test(text)) {
    severity = 'P1';
  } else if (category === 'feature' || /\b(typo|accent|accented|spacing|minor|cosmetic)\b/.test(text)) {
    severity = 'P3';
  }

  const templates: Record<
    TicketCategory,
    { root: string; action: string; tags: string[]; replyLead: string }
  > = {
    auth_sso: {
      root: 'Likely SAML assertion clock skew, expired IdP signing certificate, or mismatched callback/cookie SameSite policy.',
      action: 'Inspect IdP metadata & callback logs, verify JWT/SAML clock tolerance, and validate session cookie flags.',
      tags: ['saml-sso', 'auth', 'session'],
      replyLead:
        'We have escalated your sign-in issue to our identity team and are inspecting the SAML/OAuth callback logs for your organization right now.',
    },
    billing: {
      root: 'Potential missing idempotency key on retry or webhook race condition between payment intent confirmation and invoice creation.',
      action: 'Cross-check Stripe event IDs against billing ledger, confirm idempotency guard, and issue immediate refund if duplicated.',
      tags: ['billing', 'idempotency', 'payments'],
      replyLead:
        'Thank you for flagging this billing discrepancy. We are auditing the transaction ledger now and will ensure any duplicate charge is refunded promptly.',
    },
    performance: {
      root: 'Possible N+1 resolver query, exhausted DB connection pool, or unindexed filter under high concurrent load.',
      action: 'Capture slow query trace and pool metrics, verify DataLoader batching, and scale read replicas or query caching.',
      tags: ['latency', 'database', 'scaling'],
      replyLead:
        'We detected elevated latency on your workspace endpoints and have our backend team profiling the affected queries right now.',
    },
    security: {
      root: 'Potential access control bypass, exposed secret, or unvalidated outbound request path.',
      action: 'Contain affected surface immediately, rotate impacted credentials, and run targeted security regression tests.',
      tags: ['security', 'incident', 'audit'],
      replyLead:
        'Our security team has prioritized this report as high-urgency and is actively investigating with full audit logging enabled.',
    },
    bug: {
      root: 'Unhandled edge case in client serialization, encoding (UTF-8/accents), or state synchronization.',
      action: 'Reproduce with customer payload in staging, add a regression test, and ship a targeted patch.',
      tags: ['bug', 'regression'],
      replyLead:
        'Thanks for the detailed report — we have reproduced the issue internally and queued a fix for our next release.',
    },
    feature: {
      root: 'Enhancement request outside current product behavior; no service degradation detected.',
      action: 'Log customer impact in product backlog and confirm workaround options.',
      tags: ['feature-request', 'roadmap'],
      replyLead:
        'Thank you for the suggestion! We have logged this enhancement request with our product team and will keep you updated.',
    },
  };

  const tpl = templates[category];
  const summary = `[${severity}] ${customerOrg}: ${title.trim()}`;
  const draftReply = `Hi ${customerOrg} team,\n\n${tpl.replyLead} Based on our initial triage (${severity}, SLA target: ${SLA_BY_SEVERITY[severity]} min), we will follow up with a concrete status update shortly.\n\nBest regards,\nSupport Engineering`;

  return {
    severity,
    category,
    confidence: 0.86,
    slaMinutes: SLA_BY_SEVERITY[severity],
    summary,
    rootCauseHypothesis: tpl.root,
    recommendedAction: tpl.action,
    draftReply,
    tags: tpl.tags,
    engine: 'heuristic-fallback',
    model: 'deterministic-rules-v1',
    latencyMs: Math.max(1, Math.round(latencyMs)),
    triagedAt: new Date().toISOString(),
  };
}

export function buildTriagePrompt(ticket: {
  title: string;
  description: string;
  customerOrg: string;
  channel: string;
}): string {
  return [
    'You are an enterprise Support & Incident Triage AI.',
    'Analyze the ticket below and return ONLY valid JSON matching this exact shape (no markdown fences):',
    '{',
    '  "severity": "P0" | "P1" | "P2" | "P3",',
    '  "category": "auth_sso" | "billing" | "performance" | "security" | "bug" | "feature",',
    '  "confidence": number between 0.5 and 0.99,',
    '  "summary": "1 concise sentence summarizing impact",',
    '  "rootCauseHypothesis": "1-2 sentences on likely technical root cause",',
    '  "recommendedAction": "1-2 concrete next steps for the engineering team",',
    '  "draftReply": "Polite, clear customer-facing reply ready for human review",',
    '  "tags": ["up to 4 short lowercase tags"]',
    '}',
    '',
    `Organization: ${ticket.customerOrg}`,
    `Channel: ${ticket.channel}`,
    `Title: ${ticket.title}`,
    `Description: ${ticket.description}`,
  ].join('\n');
}

export function parseJsonFromModelText(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(fenced);
  } catch {
    const start = fenced.indexOf('{');
    const end = fenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(fenced.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}
