import type { AuditEntry, Severity, Ticket, UserRole } from '../core/types';

function headers(workspaceId: string, role: UserRole): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-workspace-id': workspaceId,
    'x-user-role': role,
  };
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchWorkspace(
  workspaceId: string,
  role: UserRole,
): Promise<{ tickets: Ticket[]; audit: AuditEntry[] }> {
  return requestJson(`/api/tickets?ws=${encodeURIComponent(workspaceId)}`, {
    method: 'GET',
    headers: headers(workspaceId, role),
  });
}

export async function createTicket(
  workspaceId: string,
  role: UserRole,
  input: {
    title: string;
    description: string;
    customerOrg: string;
    customerEmail: string;
    channel: Ticket['channel'];
  },
): Promise<Ticket> {
  const data = await requestJson<{ ticket: Ticket }>('/api/tickets', {
    method: 'POST',
    headers: headers(workspaceId, role),
    body: JSON.stringify(input),
  });
  return data.ticket;
}

export async function resetWorkspace(
  workspaceId: string,
  role: UserRole,
): Promise<{ tickets: Ticket[]; audit: AuditEntry[] }> {
  return requestJson('/api/tickets', {
    method: 'DELETE',
    headers: headers(workspaceId, role),
  });
}

export async function streamTriage(
  workspaceId: string,
  role: UserRole,
  ticketId: string,
  callbacks: {
    onStage: (text: string) => void;
    onChunk: (text: string) => void;
    onDone: (ticket: Ticket) => void;
  },
  turnstileToken?: string,
): Promise<void> {
  const reqHeaders = headers(workspaceId, role);
  if (turnstileToken) {
    reqHeaders['cf-turnstile-response'] = turnstileToken;
  }

  const res = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}/triage`, {
    method: 'POST',
    headers: reqHeaders,
  });

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Triage failed (${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('Streaming not supported in this browser');

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      let eventName = 'message';
      let dataLine = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      const payload = JSON.parse(dataLine) as { text?: string; ticket?: Ticket; error?: string };
      if (eventName === 'stage' && payload.text) callbacks.onStage(payload.text);
      if (eventName === 'chunk' && payload.text) callbacks.onChunk(payload.text);
      if (eventName === 'done' && payload.ticket) callbacks.onDone(payload.ticket);
      if (eventName === 'error') throw new Error(payload.error || 'Stream error');
    }
  }
}

export async function performTicketAction(
  workspaceId: string,
  role: UserRole,
  ticketId: string,
  payload:
    | { action: 'approve'; replyText: string }
    | { action: 'resolve' }
    | { action: 'override_severity'; severity: Severity },
): Promise<Ticket> {
  const data = await requestJson<{ ticket: Ticket }>(
    `/api/tickets/${encodeURIComponent(ticketId)}/action`,
    {
      method: 'POST',
      headers: headers(workspaceId, role),
      body: JSON.stringify(payload),
    },
  );
  return data.ticket;
}

export async function dispatchToWebhook(
  workspaceId: string,
  role: UserRole,
  ticketId: string,
  targetUrl: string,
  signingSecret?: string,
): Promise<{ ok: boolean; status: number; durationMs: number; targetUrl: string; signed: boolean }> {
  return requestJson(`/api/tickets/${encodeURIComponent(ticketId)}/dispatch`, {
    method: 'POST',
    headers: headers(workspaceId, role),
    body: JSON.stringify({ targetUrl, signingSecret: signingSecret?.trim() || undefined }),
  });
}
