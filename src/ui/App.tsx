import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Github,
  History,
  Lock,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Send,
  Shield,
  Sparkles,
  Sun,
  UserCheck,
  Webhook,
  Zap,
} from 'lucide-react';
import { hasPermission } from '../core/rbac';
import type { AuditEntry, Severity, Ticket, UserRole } from '../core/types';
import {
  createTicket,
  dispatchToWebhook,
  fetchWorkspace,
  performTicketAction,
  resetWorkspace,
  streamTriage,
} from './api';
import { getTurnstileToken } from './turnstileClient';

const WS_KEY = 'triageflow_workspace_id';
const THEME_KEY = 'triageflow_theme';

function getOrCreateWorkspaceId(): string {
  const existing = localStorage.getItem(WS_KEY);
  if (existing) return existing;
  const fresh = `ws_${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(WS_KEY, fresh);
  return fresh;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

export function App() {
  const workspaceId = useMemo(() => getOrCreateWorkspaceId(), []);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light',
  );
  const [role, setRole] = useState<UserRole>('admin');
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'triage' | 'webhook' | 'audit'>('triage');

  const [filter, setFilter] = useState<'all' | 'P0' | 'P1' | 'open' | 'triaged'>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [streamStage, setStreamStage] = useState('');
  const [streamBuffer, setStreamBuffer] = useState('');
  const [draftReply, setDraftReply] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [newForm, setNewForm] = useState({
    title: '',
    description: '',
    customerOrg: '',
    customerEmail: '',
    channel: 'portal' as Ticket['channel'],
  });
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  const loadData = useCallback(
    async (selectFirst = false) => {
      try {
        const data = await fetchWorkspace(workspaceId, role);
        setTickets(data.tickets);
        setAudit(data.audit);
        setSelectedId((prev) => {
          if (selectFirst && data.tickets[0]) return data.tickets[0].id;
          if (prev && data.tickets.some((t) => t.id === prev)) return prev;
          return data.tickets[0]?.id ?? null;
        });
      } catch (err) {
        notify('err', err instanceof Error ? err.message : 'Failed to load workspace');
      } finally {
        setLoading(false);
      }
    },
    [workspaceId, role, notify],
  );

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedId) ?? null,
    [tickets, selectedId],
  );

  useEffect(() => {
    if (selectedTicket) {
      setDraftReply(selectedTicket.approvedReply ?? selectedTicket.triage?.draftReply ?? '');
      setStreamBuffer('');
      setStreamStage('');
    }
  }, [selectedTicket]);

  const filteredTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (filter === 'P0' && t.severity !== 'P0') return false;
      if (filter === 'P1' && t.severity !== 'P1') return false;
      if (filter === 'open' && t.status !== 'open') return false;
      if (filter === 'triaged' && t.status !== 'triaged') return false;
      if (q && !`${t.title} ${t.customerOrg} ${t.category}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tickets, filter, search]);

  const handleRunTriage = async () => {
    if (!selectedTicket) return;
    setStreaming(true);
    setStreamStage('Connecting to triage stream...');
    setStreamBuffer('');
    setActiveTab('triage');

    try {
      const turnstileToken = await getTurnstileToken('run_triage');
      await streamTriage(
        workspaceId,
        role,
        selectedTicket.id,
        {
          onStage: (text) => setStreamStage(text),
          onChunk: (text) => setStreamBuffer((prev) => prev + text),
          onDone: (updated) => {
            setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
            setDraftReply(updated.triage?.draftReply ?? '');
            notify(
              'ok',
              `Triaged as ${updated.severity} via ${updated.triage?.engine === 'gemini-live' ? 'Live Gemini' : 'Fallback Heuristic'}`,
            );
            loadData(false);
          },
        },
        turnstileToken,
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'AI triage failed');
    } finally {
      setStreaming(false);
    }
  };

  const handleApproveReply = async () => {
    if (!selectedTicket) return;
    setBusy('approve');
    try {
      const updated = await performTicketAction(workspaceId, role, selectedTicket.id, {
        action: 'approve',
        replyText: draftReply,
      });
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      notify('ok', 'Reply approved and logged to audit trail');
      loadData(false);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Approval blocked');
    } finally {
      setBusy(null);
    }
  };

  const handleResolve = async () => {
    if (!selectedTicket) return;
    setBusy('resolve');
    try {
      const updated = await performTicketAction(workspaceId, role, selectedTicket.id, {
        action: 'resolve',
      });
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      notify('ok', 'Ticket marked resolved');
      loadData(false);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Resolve failed');
    } finally {
      setBusy(null);
    }
  };

  const handleSeverityChange = async (severity: Severity) => {
    if (!selectedTicket) return;
    setBusy('sev');
    try {
      const updated = await performTicketAction(workspaceId, role, selectedTicket.id, {
        action: 'override_severity',
        severity,
      });
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      notify('ok', `Severity overridden to ${severity}`);
      loadData(false);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Severity override blocked');
    } finally {
      setBusy(null);
    }
  };

  const handleDispatchWebhook = async () => {
    if (!selectedTicket || !webhookUrl.trim()) return;
    setBusy('dispatch');
    try {
      const res = await dispatchToWebhook(
        workspaceId,
        role,
        selectedTicket.id,
        webhookUrl.trim(),
        webhookSecret,
      );
      const signedNote = res.signed ? ' • HMAC-SHA256 signed' : ' • unsigned';
      notify('ok', `Dispatched -> HTTP ${res.status} (${res.durationMs}ms${signedNote})`);
      loadData(false);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Webhook dispatch blocked');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('create');
    try {
      const created = await createTicket(workspaceId, role, newForm);
      setTickets((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setShowNewModal(false);
      setNewForm({ title: '', description: '', customerOrg: '', customerEmail: '', channel: 'portal' });
      notify('ok', 'New ticket created in queue');
      loadData(false);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Could not create ticket');
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    setBusy('reset');
    try {
      const data = await resetWorkspace(workspaceId, role);
      setTickets(data.tickets);
      setAudit(data.audit);
      setSelectedId(data.tickets[0]?.id ?? null);
      notify('ok', 'Workspace reset to seeded enterprise queue');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Reset requires Admin role');
    } finally {
      setBusy(null);
    }
  };

  const canCreate = hasPermission(role, 'ticket:create');
  const canTriage = hasPermission(role, 'ticket:triage');
  const canApprove = hasPermission(role, 'ticket:approve_reply');
  const canOverride = hasPermission(role, 'ticket:override_severity');
  const canDispatch = hasPermission(role, 'webhook:dispatch');
  const canReset = hasPermission(role, 'workspace:reset');

  const p0Count = tickets.filter((t) => t.severity === 'P0').length;
  const triagedCount = tickets.filter((t) => t.triage !== null).length;
  const approvedCount = tickets.filter((t) => t.status === 'approved' || t.status === 'resolved').length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Zap size={18} />
          </div>
          <div>
            <div className="brand-title">TriageFlow</div>
            <div className="brand-sub">AI Incident Triage • Streaming Structured Output • RBAC</div>
          </div>
        </div>

        <div className="topbar-controls">
          <div className="role-switcher" role="group" aria-label="Active RBAC Role">
            {(['admin', 'agent', 'viewer'] as UserRole[]).map((r) => (
              <button
                key={r}
                type="button"
                className={`role-btn ${role === r ? 'active' : ''}`}
                onClick={() => setRole(r)}
              >
                {r === 'admin' && <Shield size={13} />}
                {r === 'agent' && <UserCheck size={13} />}
                {r === 'viewer' && <Eye size={13} />}
                {r.charAt(0).toUpperCase() + r.slice(1)}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!canCreate}
            onClick={() => setShowNewModal(true)}
            title={canCreate ? 'Create a new support ticket' : 'Requires Agent or Admin role'}
          >
            <Plus size={14} /> New Ticket
          </button>

          <button
            type="button"
            className="btn"
            disabled={!canReset || busy === 'reset'}
            onClick={handleReset}
            title={canReset ? 'Reset demo workspace' : 'Admin only'}
          >
            <RotateCcw size={14} /> Reset
          </button>

          <button
            type="button"
            className="btn icon-btn"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            aria-label="Toggle color theme"
          >
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
          </button>

          <a
            className="btn icon-btn"
            href="https://github.com/chernandezweb/triageflow"
            target="_blank"
            rel="noreferrer"
            aria-label="View source on GitHub"
          >
            <Github size={15} />
          </a>
        </div>
      </header>

      <section className="kpi-strip">
        <div className="kpi-card">
          <div>
            <div className="kpi-label">Active Queue</div>
            <div className="kpi-val">{tickets.length}</div>
          </div>
          <AlertCircle size={20} color="var(--accent)" />
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">P0 Critical Incidents</div>
            <div className="kpi-val" style={{ color: 'var(--p0-text)' }}>{p0Count}</div>
          </div>
          <Clock size={20} color="var(--p0-text)" />
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">AI Triaged</div>
            <div className="kpi-val">{triagedCount} / {tickets.length}</div>
          </div>
          <Sparkles size={20} color="var(--accent)" />
        </div>
        <div className="kpi-card">
          <div>
            <div className="kpi-label">Human Approved</div>
            <div className="kpi-val" style={{ color: 'var(--ok-text)' }}>{approvedCount}</div>
          </div>
          <CheckCircle2 size={20} color="var(--ok-text)" />
        </div>
      </section>

      <main className="workspace">
        <aside className="queue-pane">
          <div className="queue-controls">
            <div className="search-box">
              <Search size={14} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tickets, org, category..."
              />
            </div>
            <div className="filter-pills">
              {(['all', 'P0', 'P1', 'open', 'triaged'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`pill ${filter === f ? 'active' : ''}`}
                  onClick={() => setFilter(f)}
                >
                  {f === 'all' ? 'All' : f.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="ticket-list">
            {loading && <div className="detail-sub" style={{ padding: 12 }}>Loading queue...</div>}
            {!loading &&
              filteredTickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`ticket-card ${selectedId === t.id ? 'selected' : ''}`}
                  onClick={() => setSelectedId(t.id)}
                >
                  <div className="ticket-card-top">
                    <span className={`badge sev-${t.severity}`}>{t.severity}</span>
                    <span className={`badge status-${t.status}`}>{t.status.toUpperCase()}</span>
                  </div>
                  <div className="ticket-title">{t.title}</div>
                  <div className="ticket-meta">
                    <span>{t.customerOrg}</span>
                    <span className="mono">{formatTime(t.createdAt)}</span>
                  </div>
                </button>
              ))}
          </div>
        </aside>

        <section className="detail-pane">
          {role === 'viewer' && (
            <div className="rbac-banner">
              <Lock size={14} />
              Read-only Viewer mode active — mutations (AI Triage, Approve Reply, Webhook Dispatch) are enforced as 403 Forbidden by the backend.
            </div>
          )}

          {selectedTicket ? (
            <>
              <div className="panel">
                <div className="detail-header">
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className={`badge sev-${selectedTicket.severity}`}>
                        {selectedTicket.severity}
                      </span>
                      <span className={`badge status-${selectedTicket.status}`}>
                        {selectedTicket.status.toUpperCase()}
                      </span>
                      <span className="badge status-open mono">{selectedTicket.category}</span>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-subtle)' }}>
                        {selectedTicket.id}
                      </span>
                    </div>
                    <h1 className="detail-title">{selectedTicket.title}</h1>
                    <div className="detail-sub">
                      <span><strong>{selectedTicket.customerOrg}</strong> ({selectedTicket.customerEmail})</span>
                      <span>•</span>
                      <span>Channel: {selectedTicket.channel}</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {canOverride && (
                      <select
                        aria-label="Override severity"
                        className="btn"
                        value={selectedTicket.severity}
                        disabled={busy === 'sev'}
                        onChange={(e) => handleSeverityChange(e.target.value as Severity)}
                      >
                        <option value="P0">P0 Critical</option>
                        <option value="P1">P1 High</option>
                        <option value="P2">P2 Medium</option>
                        <option value="P3">P3 Low</option>
                      </select>
                    )}

                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!canTriage || streaming}
                      onClick={handleRunTriage}
                    >
                      <Sparkles size={14} />
                      {streaming ? 'Streaming AI Triage...' : 'Run AI Triage'}
                    </button>
                  </div>
                </div>

                <p className="detail-desc">{selectedTicket.description}</p>
              </div>

              <div className="panel">
                <div className="tabs">
                  <button
                    type="button"
                    className={`tab-btn ${activeTab === 'triage' ? 'active' : ''}`}
                    onClick={() => setActiveTab('triage')}
                  >
                    <Sparkles size={14} /> AI Triage &amp; Reply
                  </button>
                  <button
                    type="button"
                    className={`tab-btn ${activeTab === 'webhook' ? 'active' : ''}`}
                    onClick={() => setActiveTab('webhook')}
                  >
                    <Webhook size={14} /> HookPulse Dispatch
                  </button>
                  <button
                    type="button"
                    className={`tab-btn ${activeTab === 'audit' ? 'active' : ''}`}
                    onClick={() => setActiveTab('audit')}
                  >
                    <History size={14} /> Audit Trail ({audit.length})
                  </button>
                </div>

                {activeTab === 'triage' && (
                  <>
                    {streaming && (
                      <div style={{ marginBottom: 14 }}>
                        <div className="detail-sub" style={{ marginBottom: 8 }}>
                          <Sparkles size={13} color="var(--accent)" /> {streamStage}
                        </div>
                        <pre className="stream-box mono">{streamBuffer || 'Waiting for stream chunks...'}</pre>
                      </div>
                    )}

                    {selectedTicket.triage ? (
                      <>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                          <span className="badge status-triaged">
                            SLA Target: {selectedTicket.triage.slaMinutes} min
                          </span>
                          <span className="badge status-open">
                            Confidence: {Math.round(selectedTicket.triage.confidence * 100)}%
                          </span>
                          <span className="badge status-open mono">
                            Engine: {selectedTicket.triage.engine} ({selectedTicket.triage.latencyMs}ms)
                          </span>
                        </div>

                        <div className="triage-grid">
                          <div className="info-card">
                            <h4>Root-Cause Hypothesis</h4>
                            <p>{selectedTicket.triage.rootCauseHypothesis}</p>
                          </div>
                          <div className="info-card">
                            <h4>Recommended Next Action</h4>
                            <p>{selectedTicket.triage.recommendedAction}</p>
                          </div>
                        </div>

                        <div className="info-card">
                          <h4>Human-in-the-Loop Customer Reply</h4>
                          <textarea
                            className="reply-editor"
                            value={draftReply}
                            onChange={(e) => setDraftReply(e.target.value)}
                            disabled={!canApprove}
                          />
                          <div className="action-row">
                            <span className="detail-sub">
                              {selectedTicket.approvedReply
                                ? 'Approved reply recorded in audit log.'
                                : 'Review or edit the AI draft before sending.'}
                            </span>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                type="button"
                                className="btn btn-success"
                                disabled={!canApprove || busy === 'approve' || !draftReply.trim()}
                                onClick={handleApproveReply}
                              >
                                <Send size={13} /> Approve &amp; Send Reply
                              </button>
                              <button
                                type="button"
                                className="btn"
                                disabled={!canApprove || busy === 'resolve'}
                                onClick={handleResolve}
                              >
                                <CheckCircle2 size={13} /> Mark Resolved
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      !streaming && (
                        <div className="info-card">
                          <h4>Not Triaged Yet</h4>
                          <p>
                            Click <strong>Run AI Triage</strong> above to stream structured severity classification, root-cause analysis, and a customer-ready reply.
                          </p>
                        </div>
                      )
                    )}
                  </>
                )}

                {activeTab === 'webhook' && (
                  <div className="info-card">
                    <h4>Forward Triaged Incident to HookPulse (Admin Only • SSRF Protected)</h4>
                    <p style={{ marginBottom: 8 }}>
                      Paste a public HTTPS webhook endpoint — for example, open{' '}
                      <a href="https://hookpulse.netlify.app" target="_blank" rel="noreferrer">
                        HookPulse
                      </a>
                      , copy your <code className="mono">/hooks/ep_...</code> Ingest Endpoint URL, and paste it below — to dispatch this ticket as an incident event with an automatic <code className="mono">Idempotency-Key</code>.
                    </p>
                    <div className="dispatch-row">
                      <input
                        value={webhookUrl}
                        onChange={(e) => setWebhookUrl(e.target.value)}
                        placeholder="https://hookpulse.netlify.app/hooks/ep_..."
                        disabled={!canDispatch}
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!canDispatch || busy === 'dispatch' || !webhookUrl.trim()}
                        onClick={handleDispatchWebhook}
                      >
                        <Webhook size={14} /> Dispatch
                      </button>
                    </div>
                    <div className="dispatch-row" style={{ marginTop: 8 }}>
                      <input
                        type="password"
                        value={webhookSecret}
                        onChange={(e) => setWebhookSecret(e.target.value)}
                        placeholder="Optional: HookPulse Signing Secret (whsec_...) for HMAC-SHA256 VERIFIED badge"
                        disabled={!canDispatch}
                      />
                    </div>
                  </div>
                )}

                {activeTab === 'audit' && (
                  <div className="audit-list">
                    {audit.map((entry) => (
                      <div key={entry.id} className="audit-item">
                        <div>
                          <span className="badge status-open mono" style={{ marginRight: 8 }}>
                            {entry.action}
                          </span>
                          <strong>{entry.actorName}</strong> — {entry.detail}
                        </div>
                        <span className="mono" style={{ color: 'var(--text-subtle)', fontSize: 11.5 }}>
                          {formatTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="panel">Select a ticket from the queue to inspect.</div>
          )}
        </section>
      </main>

      {showNewModal && (
        <div className="modal-backdrop" onClick={() => setShowNewModal(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateTicket}>
            <h3 style={{ margin: 0 }}>Create Support / Incident Ticket</h3>
            <label className="field">
              Title
              <input
                required
                value={newForm.title}
                onChange={(e) => setNewForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="e.g., Production 503 outage on checkout API"
              />
            </label>
            <label className="field">
              Organization
              <input
                required
                value={newForm.customerOrg}
                onChange={(e) => setNewForm((f) => ({ ...f, customerOrg: e.target.value }))}
                placeholder="e.g., Maple Financial"
              />
            </label>
            <label className="field">
              Customer Email
              <input
                type="email"
                value={newForm.customerEmail}
                onChange={(e) => setNewForm((f) => ({ ...f, customerEmail: e.target.value }))}
                placeholder="ops@company.com"
              />
            </label>
            <label className="field">
              Description
              <textarea
                required
                rows={4}
                value={newForm.description}
                onChange={(e) => setNewForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Describe symptoms, error codes, and user impact..."
              />
            </label>
            <div className="action-row">
              <button type="button" className="btn" onClick={() => setShowNewModal(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy === 'create'}>
                Create Ticket
              </button>
            </div>
          </form>
        </div>
      )}

      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
