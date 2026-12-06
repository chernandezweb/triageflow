# TriageFlow

An applied AI **Support & Incident Triage Console** built with **React 19**, **TypeScript**, **Vite**, **Netlify Functions**, **Server-Sent Events (SSE) streaming**, and **Netlify Blobs**.

**Live App:** [https://triageflow-console.netlify.app](https://triageflow-console.netlify.app)

## How It Works

```mermaid
flowchart LR
    subgraph Intake["1. Ticket Intake & RBAC"]
        A["Support Portal / Email / Slack"]
        B["RBAC Guard (Admin / Agent / Viewer)"]
    end

    subgraph AI["2. Streaming AI Triage (SSE)"]
        C["POST /api/tickets/:id/triage"]
        D["Gemini 2.5 Flash Stream"]
        E["Strict JSON Schema Validator"]
        F["Deterministic Fallback Engine"]
    end

    subgraph Human["3. Human-in-the-Loop & Audit"]
        G["Edit & Approve Draft Reply"]
        H["Netlify Blobs (Tickets + Audit Log)"]
        I["SSRF-Guarded Webhook Dispatch (HookPulse)"]
    end

    A --> B --> C --> D --> E
    E -->|"Valid JSON"| H
    E -->|"Invalid / Timeout"| F --> H
    H <--> G
    H -->|"Admin Dispatch"| I
```

## Key Features

- **Streaming Structured AI Triage (SSE):** Streams real-time classification (`P0`–`P3` severity, SLA target, category, root-cause hypothesis, recommended action, and customer-ready draft reply) over `text/event-stream`.
- **Schema Validation + Graceful Fallback:** Validates every LLM JSON response against a strict schema (`validateTriageCandidate`) and automatically falls back to a deterministic classifier if the upstream model is unconfigured, times out, or returns malformed output.
- **Role-Based Access Control (RBAC):** Live `Admin` / `Agent` / `Viewer` role switcher enforced both in the UI and on every backend endpoint (`403 Forbidden` for unauthorized mutations).
- **Human-in-the-Loop Approval & Audit Trail:** Agents review and edit AI drafts before approving; every state transition is logged with actor role and timestamp.
- **HookPulse Webhook Bridge (SSRF-Protected):** Admins can dispatch triaged incidents directly to [HookPulse](https://hookpulse.netlify.app) (or any public HTTPS webhook endpoint) while private/loopback/metadata IPs are blocked.

## Local Development & Testing

```bash
npm install
npm test        # Run Vitest RBAC, schema validation, and service tests
npm run build   # Type-check (tsc --noEmit) & production Vite build
```
