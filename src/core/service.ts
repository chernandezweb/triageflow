import crypto from 'node:crypto';
import { hasPermission, type Permission } from './rbac';
import { runHeuristicTriage } from './triageEngine';
import type {
  AuditEntry,
  CreateTicketInput,
  Severity,
  Ticket,
  TicketStore,
  TriageAnalysis,
  UserRole,
} from './types';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface Actor {
  role: UserRole;
  name: string;
}

export const SEED_TICKETS: Array<Omit<CreateTicketInput, 'workspaceId'>> = [
  {
    title: 'SAML SSO redirect loop blocking 400+ brokers after certificate renewal',
    description:
      'Since 08:15 EST, brokers signing into the training portal via corporate Azure AD SAML SSO are redirected back to /login with 401 Invalid Assertion. Production users cannot log in.',
    customerEmail: 'ops-lead@northstar-insurance.ca',
    customerOrg: 'Northstar Insurance',
    channel: 'portal',
  },
  {
    title: 'Duplicate Stripe invoice charged twice on renewal webhook retry',
    description:
      'Our enterprise annual plan ($2,400 CAD) was billed twice 14 seconds apart after a brief gateway timeout. Please confirm idempotency handling and refund the duplicate charge.',
    customerEmail: 'finance@atelier-montreal.io',
    customerOrg: 'Atelier Montreal',
    channel: 'email',
  },
  {
    title: 'GraphQL cohort progress report timing out under 1,000 concurrent learners',
    description:
      'Calling the courseCompletionReport GraphQL query during Monday morning onboarding peaks causes 504 timeouts after 30s. Database CPU spikes to 96%.',
    customerEmail: 'platform@eduscale.org',
    customerOrg: 'EduScale',
    channel: 'slack',
  },
  {
    title: 'Exported French PDF certificates render accented characters as boxes',
    description:
      'When learners download their bilingual completion certificate, French accents like é, è, and ç appear corrupted in the header title. Minor cosmetic issue but visible to HR.',
    customerEmail: 'formation@quebec-conseil.ca',
    customerOrg: 'Québec Conseil',
    channel: 'portal',
  },
];

export class TriageService {
  constructor(private readonly store: TicketStore) {}

  private requirePermission(actor: Actor, permission: Permission): void {
    if (!hasPermission(actor.role, permission)) {
      throw new HttpError(
        403,
        `Role "${actor.role}" does not have permission "${permission}"`,
      );
    }
  }

  private async logAudit(
    workspaceId: string,
    ticketId: string,
    action: AuditEntry['action'],
    actor: Actor,
    detail: string,
  ): Promise<AuditEntry> {
    return this.store.appendAudit(workspaceId, {
      id: `aud_${crypto.randomBytes(6).toString('hex')}`,
      ticketId,
      action,
      actorRole: actor.role,
      actorName: actor.name,
      detail,
      timestamp: new Date().toISOString(),
    });
  }

  async listWorkspace(workspaceId: string): Promise<{ tickets: Ticket[]; audit: AuditEntry[] }> {
    let tickets = await this.store.listTickets(workspaceId);
    if (tickets.length === 0) {
      tickets = await this.seedWorkspace(workspaceId);
    }
    const audit = await this.store.listAudit(workspaceId, 40);
    return { tickets, audit };
  }

  async seedWorkspace(workspaceId: string): Promise<Ticket[]> {
    const created: Ticket[] = [];
    const baseMs = Date.now() - SEED_TICKETS.length * 120_000;

    for (let i = 0; i < SEED_TICKETS.length; i++) {
      const seed = SEED_TICKETS[i];
      const now = new Date(baseMs + i * 120_000).toISOString();
      const preview = runHeuristicTriage(seed.title, seed.description, seed.customerOrg, 12);
      const ticket: Ticket = {
        id: `tkt_${crypto.randomBytes(5).toString('hex')}`,
        workspaceId,
        title: seed.title,
        description: seed.description,
        customerEmail: seed.customerEmail,
        customerOrg: seed.customerOrg,
        channel: seed.channel ?? 'portal',
        status: i === 0 ? 'triaged' : 'open',
        severity: preview.severity,
        category: preview.category,
        triage: i === 0 ? preview : null,
        approvedReply: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.store.saveTicket(ticket);
      created.push(ticket);
    }

    await this.logAudit(
      workspaceId,
      created[0].id,
      'ticket.created',
      { role: 'admin', name: 'System Seed' },
      `Initialized workspace with ${created.length} enterprise tickets`,
    );

    return this.store.listTickets(workspaceId);
  }

  async createTicket(input: CreateTicketInput, actor: Actor): Promise<Ticket> {
    this.requirePermission(actor, 'ticket:create');

    const title = input.title.trim();
    const description = input.description.trim();
    if (!title || !description) {
      throw new HttpError(400, 'Ticket title and description are required');
    }

    const preview = runHeuristicTriage(title, description, input.customerOrg || 'Customer', 5);
    const now = new Date().toISOString();
    const ticket: Ticket = {
      id: `tkt_${crypto.randomBytes(5).toString('hex')}`,
      workspaceId: input.workspaceId,
      title,
      description,
      customerEmail: input.customerEmail.trim() || 'support@customer.io',
      customerOrg: input.customerOrg.trim() || 'Enterprise Customer',
      channel: input.channel ?? 'portal',
      status: 'open',
      severity: preview.severity,
      category: preview.category,
      triage: null,
      approvedReply: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.store.saveTicket(ticket);
    await this.logAudit(
      input.workspaceId,
      ticket.id,
      'ticket.created',
      actor,
      `Created ticket "${ticket.title.slice(0, 60)}"`,
    );
    return ticket;
  }

  async saveTriageResult(
    workspaceId: string,
    ticketId: string,
    analysis: TriageAnalysis,
    actor: Actor,
  ): Promise<Ticket> {
    this.requirePermission(actor, 'ticket:triage');

    const ticket = await this.store.getTicket(workspaceId, ticketId);
    if (!ticket) throw new HttpError(404, 'Ticket not found');

    const updated: Ticket = {
      ...ticket,
      status: ticket.status === 'open' ? 'triaged' : ticket.status,
      severity: analysis.severity,
      category: analysis.category,
      triage: analysis,
      updatedAt: new Date().toISOString(),
    };

    await this.store.saveTicket(updated);
    await this.logAudit(
      workspaceId,
      ticket.id,
      'ai.triaged',
      actor,
      `Triaged as ${analysis.severity} (${analysis.category}) via ${analysis.engine} in ${analysis.latencyMs}ms`,
    );
    return updated;
  }

  async approveReply(
    workspaceId: string,
    ticketId: string,
    replyText: string,
    actor: Actor,
  ): Promise<Ticket> {
    this.requirePermission(actor, 'ticket:approve_reply');

    const trimmed = replyText.trim();
    if (!trimmed) throw new HttpError(400, 'Reply text cannot be empty');

    const ticket = await this.store.getTicket(workspaceId, ticketId);
    if (!ticket) throw new HttpError(404, 'Ticket not found');

    const updated: Ticket = {
      ...ticket,
      status: 'approved',
      approvedReply: trimmed,
      updatedAt: new Date().toISOString(),
    };

    await this.store.saveTicket(updated);
    await this.logAudit(
      workspaceId,
      ticket.id,
      'reply.approved',
      actor,
      `Approved and queued customer response (${trimmed.length} chars)`,
    );
    return updated;
  }

  async overrideSeverity(
    workspaceId: string,
    ticketId: string,
    severity: Severity,
    actor: Actor,
  ): Promise<Ticket> {
    this.requirePermission(actor, 'ticket:override_severity');

    const ticket = await this.store.getTicket(workspaceId, ticketId);
    if (!ticket) throw new HttpError(404, 'Ticket not found');

    const updated: Ticket = {
      ...ticket,
      severity,
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveTicket(updated);
    await this.logAudit(
      workspaceId,
      ticket.id,
      'severity.overridden',
      actor,
      `Overrode severity from ${ticket.severity} -> ${severity}`,
    );
    return updated;
  }

  async resolveTicket(workspaceId: string, ticketId: string, actor: Actor): Promise<Ticket> {
    this.requirePermission(actor, 'ticket:resolve');

    const ticket = await this.store.getTicket(workspaceId, ticketId);
    if (!ticket) throw new HttpError(404, 'Ticket not found');

    const updated: Ticket = {
      ...ticket,
      status: 'resolved',
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveTicket(updated);
    await this.logAudit(
      workspaceId,
      ticket.id,
      'ticket.resolved',
      actor,
      `Marked ticket resolved`,
    );
    return updated;
  }

  async recordWebhookDispatch(
    workspaceId: string,
    ticketId: string,
    targetUrl: string,
    status: number,
    actor: Actor,
  ): Promise<void> {
    this.requirePermission(actor, 'webhook:dispatch');
    await this.logAudit(
      workspaceId,
      ticketId,
      'webhook.dispatched',
      actor,
      `Dispatched triaged payload to ${targetUrl} (HTTP ${status})`,
    );
  }

  async resetWorkspace(workspaceId: string, actor: Actor): Promise<{ tickets: Ticket[]; audit: AuditEntry[] }> {
    this.requirePermission(actor, 'workspace:reset');
    await this.store.deleteWorkspaceTickets(workspaceId);
    const tickets = await this.seedWorkspace(workspaceId);
    const audit = await this.store.listAudit(workspaceId, 40);
    return { tickets, audit };
  }
}
