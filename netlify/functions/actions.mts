import type { Config, Context } from '@netlify/functions';
import type { Severity } from '../../src/core/types';
import { errorResponse, getActor, getTriageService, getWorkspaceId } from './_lib/runtime';

export default async (req: Request, context: Context) => {
  const service = getTriageService();
  const workspaceId = getWorkspaceId(req);
  const actor = getActor(req);

  try {
    const ticketId = context.params.id;
    if (!ticketId) {
      return Response.json({ error: 'Ticket ID is required' }, { status: 400 });
    }

    const body = (await req.json()) as {
      action?: 'approve' | 'resolve' | 'override_severity';
      replyText?: string;
      severity?: Severity;
    };

    if (body.action === 'approve') {
      const ticket = await service.approveReply(workspaceId, ticketId, body.replyText ?? '', actor);
      return Response.json({ ticket }, { status: 200 });
    }

    if (body.action === 'resolve') {
      const ticket = await service.resolveTicket(workspaceId, ticketId, actor);
      return Response.json({ ticket }, { status: 200 });
    }

    if (body.action === 'override_severity' && body.severity) {
      const ticket = await service.overrideSeverity(workspaceId, ticketId, body.severity, actor);
      return Response.json({ ticket }, { status: 200 });
    }

    return Response.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/api/tickets/:id/action',
  method: ['POST'],
};
