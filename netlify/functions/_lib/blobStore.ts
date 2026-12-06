import { getStore } from '@netlify/blobs';
import type { AuditEntry, Ticket, TicketStore } from '../../../src/core/types';

/**
 * Strongly-consistent Netlify Blobs adapter for TriageFlow workspaces.
 */
export class BlobTicketStore implements TicketStore {
  private get store() {
    return getStore({ name: 'triageflow-data', consistency: 'strong' });
  }

  async listTickets(workspaceId: string): Promise<Ticket[]> {
    const { blobs } = await this.store.list({ prefix: `ws/${workspaceId}/tickets/` });
    if (blobs.length === 0) return [];
    const items = await Promise.all(
      blobs.map((b) => this.store.get(b.key, { type: 'json' }) as Promise<Ticket | null>),
    );
    return items
      .filter((t): t is Ticket => t !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getTicket(workspaceId: string, ticketId: string): Promise<Ticket | null> {
    return (await this.store.get(`ws/${workspaceId}/tickets/${ticketId}`, {
      type: 'json',
    })) as Ticket | null;
  }

  async saveTicket(ticket: Ticket): Promise<Ticket> {
    await this.store.setJSON(`ws/${ticket.workspaceId}/tickets/${ticket.id}`, ticket);
    return { ...ticket };
  }

  async deleteWorkspaceTickets(workspaceId: string): Promise<number> {
    const [{ blobs: tBlobs }, { blobs: aBlobs }] = await Promise.all([
      this.store.list({ prefix: `ws/${workspaceId}/tickets/` }),
      this.store.list({ prefix: `ws/${workspaceId}/audit/` }),
    ]);
    await Promise.all([
      ...tBlobs.map((b) => this.store.delete(b.key)),
      ...aBlobs.map((b) => this.store.delete(b.key)),
    ]);
    return tBlobs.length;
  }

  async appendAudit(workspaceId: string, entry: AuditEntry): Promise<AuditEntry> {
    await this.store.setJSON(`ws/${workspaceId}/audit/${entry.timestamp}_${entry.id}`, entry);
    return { ...entry };
  }

  async listAudit(workspaceId: string, limit = 50): Promise<AuditEntry[]> {
    const { blobs } = await this.store.list({ prefix: `ws/${workspaceId}/audit/` });
    if (blobs.length === 0) return [];
    const items = await Promise.all(
      blobs.map((b) => this.store.get(b.key, { type: 'json' }) as Promise<AuditEntry | null>),
    );
    return items
      .filter((a): a is AuditEntry => a !== null)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, limit);
  }
}
