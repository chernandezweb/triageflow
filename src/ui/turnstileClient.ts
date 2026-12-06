interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      appearance?: 'always' | 'execute' | 'interaction-only';
      theme?: 'light' | 'dark' | 'auto';
      callback: (token: string) => void;
      'error-callback'?: (code?: string) => void;
      'expired-callback'?: () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() || '';
let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstileApi(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else {
        scriptPromise = null;
        reject(new Error('Cloudflare Turnstile failed to initialize'));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Could not load Cloudflare Turnstile script'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export async function getTurnstileToken(action = 'run_triage'): Promise<string | undefined> {
  if (!SITE_KEY) return undefined;

  const api = await loadTurnstileApi();
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.bottom = '20px';
  host.style.right = '20px';
  host.style.zIndex = '9999';
  document.body.appendChild(host);

  return new Promise<string>((resolve, reject) => {
    let widgetId: string | null = null;
    let settled = false;

    const cleanup = () => {
      if (widgetId) {
        try {
          api.remove(widgetId);
        } catch {
          // ignore
        }
      }
      host.remove();
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Security verification timed out. Please try again.'));
    }, 20_000);

    widgetId = api.render(host, {
      sitekey: SITE_KEY,
      action,
      appearance: 'interaction-only',
      theme: 'auto',
      callback: (token: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        resolve(token);
      },
      'error-callback': (code?: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        const suffix = code ? ` (code ${code})` : '';
        reject(new Error(`Security verification failed${suffix}. Please refresh and try again.`));
      },
      'expired-callback': () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        reject(new Error('Security verification expired. Please try again.'));
      },
    });
  });
}
