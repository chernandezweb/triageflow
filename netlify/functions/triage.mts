import { GoogleGenAI } from '@google/genai';
import type { Config, Context } from '@netlify/functions';
import { hasPermission } from '../../src/core/rbac';
import { verifyTurnstileToken } from '../../src/core/turnstile';
import {
  buildTriagePrompt,
  parseJsonFromModelText,
  runHeuristicTriage,
  validateTriageCandidate,
} from '../../src/core/triageEngine';
import type { TriageAnalysis } from '../../src/core/types';
import { errorResponse, getActor, getTriageService, getWorkspaceId } from './_lib/runtime';

function sseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export default async (req: Request, context: Context) => {
  const service = getTriageService();
  const workspaceId = getWorkspaceId(req);
  const actor = getActor(req);

  try {
    if (!hasPermission(actor.role, 'ticket:triage')) {
      return Response.json(
        { error: `Role "${actor.role}" cannot run AI triage (requires Agent or Admin)` },
        { status: 403 },
      );
    }

    const turnstileSecret = process.env.TURNSTILE_SECRET;
    const turnstileHostnames = (process.env.TURNSTILE_HOSTNAMES ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean);

    if (turnstileSecret && turnstileHostnames.length > 0) {
      const clientIp =
        req.headers.get('x-nf-client-connection-ip') ??
        req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
        null;

      const verified = await verifyTurnstileToken({
        token: req.headers.get('cf-turnstile-response'),
        secret: turnstileSecret,
        expectedAction: 'run_triage',
        expectedHostnames: turnstileHostnames,
        remoteIp: clientIp,
      });

      if (!verified.ok) {
        return Response.json(
          { error: verified.reason ?? 'Bot verification failed' },
          { status: 403 },
        );
      }
    }

    const ticketId = context.params.id;
    if (!ticketId) {
      return Response.json({ error: 'Ticket ID is required' }, { status: 400 });
    }

    const { tickets } = await service.listWorkspace(workspaceId);
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return Response.json({ error: 'Ticket not found' }, { status: 404 });
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const started = Date.now();
        try {
          controller.enqueue(
            sseEvent('stage', { text: 'Inspecting ticket context & SLA signals...' }),
          );

          let analysis: TriageAnalysis | null = null;
          const hasGemini = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_GEMINI_BASE_URL);

          if (hasGemini) {
            try {
              controller.enqueue(
                sseEvent('stage', { text: 'Streaming structured triage from Gemini...' }),
              );
              const ai = new GoogleGenAI({});
              const model = 'gemini-2.5-flash';
              const prompt = buildTriagePrompt(ticket);
              const responseStream = await ai.models.generateContentStream({
                model,
                contents: prompt,
              });

              let fullText = '';
              for await (const chunk of responseStream) {
                const piece = chunk.text ?? '';
                if (piece) {
                  fullText += piece;
                  controller.enqueue(sseEvent('chunk', { text: piece }));
                }
              }

              const parsed = parseJsonFromModelText(fullText);
              analysis = validateTriageCandidate(parsed, {
                engine: 'gemini-live',
                model,
                latencyMs: Date.now() - started,
              });
            } catch {
              controller.enqueue(
                sseEvent('stage', {
                  text: 'Live LLM unavailable — switching to deterministic fallback...',
                }),
              );
            }
          }

          if (!analysis) {
            const fallback = runHeuristicTriage(
              ticket.title,
              ticket.description,
              ticket.customerOrg,
              Date.now() - started + 120,
            );
            const previewJson = JSON.stringify(
              {
                severity: fallback.severity,
                category: fallback.category,
                confidence: fallback.confidence,
                slaMinutes: fallback.slaMinutes,
                summary: fallback.summary,
                rootCauseHypothesis: fallback.rootCauseHypothesis,
                recommendedAction: fallback.recommendedAction,
              },
              null,
              2,
            );
            // Stream deterministic chunks so the console demonstrates SSE streaming smoothly.
            const stepSize = 48;
            for (let i = 0; i < previewJson.length; i += stepSize) {
              controller.enqueue(sseEvent('chunk', { text: previewJson.slice(i, i + stepSize) }));
              await new Promise((r) => setTimeout(r, 20));
            }
            analysis = fallback;
          }

          const updated = await service.saveTriageResult(workspaceId, ticket.id, analysis, actor);
          controller.enqueue(sseEvent('done', { ticket: updated }));
        } catch (err) {
          controller.enqueue(
            sseEvent('error', {
              error: err instanceof Error ? err.message : 'Triage failed',
            }),
          );
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = {
  path: '/api/tickets/:id/triage',
  method: ['POST'],
};
