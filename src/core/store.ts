import type { AuditEntry, Ticket, TicketStore } from './types';

export class InMemoryTicketStore implements TicketStore {
  private tickets = new Map<string, Map<string, Ticket>>();
  private audits = new Map<string, AuditEntry[]>();

  async listTickets(workspaceId: string): Promise<Ticket[]> {
    const map = this.tickets.get(workspaceId);
    if (!map) return [];
    return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getTicket(workspaceId: string, ticketId: string): Promise<Ticket | null> {
    const found = this.tickets.get(workspaceId)?.get(ticketId);
    return found ? { ...found } : null;
  }

  async saveTicket(ticket: Ticket): Promise<Ticket> {
    let map = this.tickets.get(ticket.workspaceId);
    if (!map) {
      map = new Map();
      this.tickets.set(ticket.workspaceId, map);
    }
    map.set(ticket.id, { ...ticket });
    return { ...ticket };
  }

  async deleteWorkspaceTickets(workspaceId: string): Promise<number> {
    const map = this.tickets.get(workspaceId);
    const count = map?.size ?? 0;
    this.tickets.delete(workspaceId);
    this.audits.delete(workspaceId);
    return count;
  }

  async appendAudit(workspaceId: string, entry: AuditEntry): Promise<AuditEntry> {
    const list = this.audits.get(workspaceId) ?? [];
    list.unshift({ ...entry });
    this.audits.set(workspaceId, list.slice(0, 100));
    return { ...entry };
  }

  async listAudit(workspaceId: string, limit = 50): Promise<AuditEntry[]> {
    return (this.audits.get(workspaceId) ?? []).slice(0, limit);
  }
}
