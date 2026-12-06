import { describe, expect, it } from 'vitest';
import { HttpError, TriageService } from '../service';
import { validateDispatchUrl } from '../ssrf';
import { InMemoryTicketStore } from '../store';
import { runHeuristicTriage } from '../triageEngine';

describe('TriageService end-to-end', () => {
  it('seeds enterprise tickets and logs audit entries on first load', async () => {
    const service = new TriageService(new InMemoryTicketStore());
    const { tickets, audit } = await service.listWorkspace('ws_demo');
    expect(tickets.length).toBe(4);
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });

  it('blocks viewer from creating, triaging, or approving replies (403)', async () => {
    const service = new TriageService(new InMemoryTicketStore());
    const { tickets } = await service.listWorkspace('ws_rbac');
    const viewer = { role: 'viewer' as const, name: 'Read-Only User' };

    await expect(
      service.createTicket(
        {
          workspaceId: 'ws_rbac',
          title: 'Test',
          description: 'Desc',
          customerEmail: 'a@b.com',
          customerOrg: 'Acme',
        },
        viewer,
      ),
    ).rejects.toThrow(HttpError);

    await expect(service.approveReply('ws_rbac', tickets[0].id, 'Hi!', viewer)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('allows agent to triage and approve replies and appends audit trail', async () => {
    const service = new TriageService(new InMemoryTicketStore());
    const { tickets } = await service.listWorkspace('ws_flow');
    const agent = { role: 'agent' as const, name: 'Carlos Agent' };
    const target = tickets.find((t) => t.status === 'open')!;

    const analysis = runHeuristicTriage(target.title, target.description, target.customerOrg);
    const triaged = await service.saveTriageResult('ws_flow', target.id, analysis, agent);
    expect(triaged.status).toBe('triaged');

    const approved = await service.approveReply('ws_flow', target.id, 'Edited reply ready.', agent);
    expect(approved.status).toBe('approved');
    expect(approved.approvedReply).toBe('Edited reply ready.');

    const { audit } = await service.listWorkspace('ws_flow');
    expect(audit.some((a) => a.action === 'reply.approved')).toBe(true);
  });

  it('blocks private and metadata URLs for webhook dispatch (SSRF)', () => {
    expect(validateDispatchUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateDispatchUrl('https://localhost:8080/hook').ok).toBe(false);
    expect(validateDispatchUrl('https://hookpulse.netlify.app/hooks/ep_123').ok).toBe(true);
  });
});
