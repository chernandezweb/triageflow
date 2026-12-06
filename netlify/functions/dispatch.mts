import { createHmac } from 'node:crypto';
import type { Config, Context } from '@netlify/functions';
import { hasPermission } from '../../src/core/rbac';
import { validateDispatchUrl } from '../../src/core/ssrf';
import { errorResponse, getActor, getTriageService, getWorkspaceId } from './_lib/runtime';

export default async (req: Request, context: Context) => {
  const service = getTriageService();
  const workspaceId = getWorkspaceId(req);
  const actor = getActor(req);

  try {
    if (!hasPermission(actor.role, 'webhook:dispatch')) {
      return Response.json(
        { error: `Role "${actor.role}" cannot dispatch external webhooks (Admin only)` },
        { status: 403 },
      );
    }

    const ticketId = context.params.id;
    if (!ticketId) {
      return Response.json({ error: 'Ticket ID is required' }, { status: 400 });
    }

    const body = (await req.json()) as { targetUrl?: string; signingSecret?: string };
    const check = validateDispatchUrl(body.targetUrl ?? '');
    if (!check.ok) {
      return Response.json({ error: check.reason }, { status: 400 });
    }

    const { tickets } = await service.listWorkspace(workspaceId);
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return Response.json({ error: 'Ticket not found' }, { status: 404 });
    }

    const payload = {
      event: 'triage.completed',
      source: 'TriageFlow',
      ticketId: ticket.id,
      severity: ticket.severity,
      category: ticket.category,
      customerOrg: ticket.customerOrg,
      title: ticket.title,
      triage: ticket.triage,
      dispatchedAt: new Date().toISOString(),
    };

    const rawBody = JSON.stringify(payload);
    const signingSecret = typeof body.signingSecret === 'string' ? body.signingSecret.trim() : '';
    const outHeaders: Record<string, string> = {
      'content-type': 'application/json',
      'idempotency-key': `tf_${ticket.id}_${ticket.updatedAt}`,
      'x-hookpulse-event': `incident.${ticket.severity.toLowerCase()}`,
    };

    if (signingSecret) {
      const ts = Math.floor(Date.now() / 1000);
      const digest = createHmac('sha256', signingSecret)
        .update(`${ts}.${rawBody}`, 'utf8')
        .digest('hex');
      outHeaders['x-hookpulse-signature'] = `t=${ts},v1=${digest}`;
    }

    const started = Date.now();
    const res = await fetch(check.url.toString(), {
      method: 'POST',
      headers: outHeaders,
      body: rawBody,
      signal: AbortSignal.timeout(8_000),
    });

    const durationMs = Date.now() - started;
    await service.recordWebhookDispatch(workspaceId, ticket.id, check.url.toString(), res.status, actor);

    return Response.json(
      {
        ok: res.ok,
        status: res.status,
        durationMs,
        targetUrl: check.url.toString(),
        signed: Boolean(signingSecret),
      },
      { status: 200 },
    );
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/api/tickets/:id/dispatch',
  method: ['POST'],
};
