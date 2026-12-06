export type UserRole = 'viewer' | 'agent' | 'admin';

export type Severity = 'P0' | 'P1' | 'P2' | 'P3';

export type TicketCategory =
  | 'auth_sso'
  | 'billing'
  | 'performance'
  | 'security'
  | 'bug'
  | 'feature';

export type TicketStatus = 'open' | 'triaged' | 'approved' | 'resolved';

export type TriageEngineMode = 'gemini-live' | 'heuristic-fallback';

export interface TriageAnalysis {
  severity: Severity;
  category: TicketCategory;
  confidence: number; // 0.0 - 1.0
  slaMinutes: number;
  summary: string;
  rootCauseHypothesis: string;
  recommendedAction: string;
  draftReply: string;
  tags: string[];
  engine: TriageEngineMode;
  model: string;
  latencyMs: number;
  triagedAt: string;
}

export interface AuditEntry {
  id: string;
  ticketId: string;
  action:
    | 'ticket.created'
    | 'ai.triaged'
    | 'reply.approved'
    | 'severity.overridden'
    | 'ticket.resolved'
    | 'webhook.dispatched';
  actorRole: UserRole;
  actorName: string;
  detail: string;
  timestamp: string;
}

export interface Ticket {
  id: string;
  workspaceId: string;
  title: string;
  description: string;
  customerEmail: string;
  customerOrg: string;
  channel: 'portal' | 'email' | 'slack' | 'webhook';
  status: TicketStatus;
  severity: Severity;
  category: TicketCategory;
  triage: TriageAnalysis | null;
  approvedReply: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTicketInput {
  workspaceId: string;
  title: string;
  description: string;
  customerEmail: string;
  customerOrg: string;
  channel?: Ticket['channel'];
}

export interface TicketStore {
  listTickets(workspaceId: string): Promise<Ticket[]>;
  getTicket(workspaceId: string, ticketId: string): Promise<Ticket | null>;
  saveTicket(ticket: Ticket): Promise<Ticket>;
  deleteWorkspaceTickets(workspaceId: string): Promise<number>;
  appendAudit(workspaceId: string, entry: AuditEntry): Promise<AuditEntry>;
  listAudit(workspaceId: string, limit?: number): Promise<AuditEntry[]>;
}
