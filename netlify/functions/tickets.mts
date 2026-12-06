import type { Config } from '@netlify/functions';
import { errorResponse, getActor, getTriageService, getWorkspaceId } from './_lib/runtime';

export default async (req: Request) => {
  const service = getTriageService();
  const workspaceId = getWorkspaceId(req);
  const actor = getActor(req);

  try {
    if (req.method === 'GET') {
      const data = await service.listWorkspace(workspaceId);
      return Response.json(data, { status: 200 });
    }

    if (req.method === 'POST') {
      const body = (await req.json()) as {
        title?: string;
        description?: string;
        customerEmail?: string;
        customerOrg?: string;
        channel?: 'portal' | 'email' | 'slack' | 'webhook';
      };

      const ticket = await service.createTicket(
        {
          workspaceId,
          title: body.title ?? '',
          description: body.description ?? '',
          customerEmail: body.customerEmail ?? '',
          customerOrg: body.customerOrg ?? '',
          channel: body.channel ?? 'portal',
        },
        actor,
      );
      return Response.json({ ticket }, { status: 201 });
    }

    if (req.method === 'DELETE') {
      const data = await service.resetWorkspace(workspaceId, actor);
      return Response.json(data, { status: 200 });
    }

    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/api/tickets',
  method: ['GET', 'POST', 'DELETE'],
};
