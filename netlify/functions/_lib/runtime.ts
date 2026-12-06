import { parseUserRole } from '../../../src/core/rbac';
import { HttpError, TriageService, type Actor } from '../../../src/core/service';
import { InMemoryTicketStore } from '../../../src/core/store';
import { BlobTicketStore } from './blobStore';

let cachedService: TriageService | null = null;

export function getTriageService(): TriageService {
  if (!cachedService) {
    const isNetlify = Boolean(
      process.env.NETLIFY === 'true' ||
      process.env.SITE_ID ||
      process.env.NETLIFY_BLOBS_CONTEXT,
    );
    const store = isNetlify ? new BlobTicketStore() : new InMemoryTicketStore();
    cachedService = new TriageService(store);
  }
  return cachedService;
}

export function getWorkspaceId(req: Request): string {
  const raw = req.headers.get('x-workspace-id') || new URL(req.url).searchParams.get('ws') || 'demo';
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return clean || 'demo';
}

export function getActor(req: Request): Actor {
  const role = parseUserRole(req.headers.get('x-user-role'));
  const labels = {
    admin: 'Carlos (Admin)',
    agent: 'Support Agent',
    viewer: 'Read-Only Viewer',
  };
  return { role, name: labels[role] };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return Response.json({ error: err.message }, { status: err.statusCode });
  }
  const msg = err instanceof Error ? err.message : 'Internal server error';
  return Response.json({ error: msg }, { status: 500 });
}
