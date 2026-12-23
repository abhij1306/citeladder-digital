export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type RetryPolicy = {
  readonly attempts: number;
  readonly baseDelayMs: number;
  readonly sleep: (ms: number) => Promise<void>;
};

export const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const DEFAULT_RETRY: RetryPolicy = { attempts: 5, baseDelayMs: 500, sleep: defaultSleep };

export function trimSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url.charAt(end - 1) === "/") end -= 1;
  return url.slice(0, end);
}

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, url: string) {
    super(`HTTP ${status} from ${url}`);
    this.name = "HttpError";
    this.status = status;
  }
}

function retryable(status: number): boolean {
  return status === 429 || status >= 500;
}

export const MAX_RETRY_DELAY_MS = 60_000;

function retryAfterMs(header: string | null, now: number): number | null {
  if (header === null || header.trim() === "") return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

function delayFor(response: Response | null, attempt: number, policy: RetryPolicy): number {
  const asked = retryAfterMs(response?.headers.get("retry-after") ?? null, Date.now());
  return Math.min(MAX_RETRY_DELAY_MS, asked ?? policy.baseDelayMs * 2 ** attempt);
}

export async function fetchWithRetry(
  fetcher: Fetch,
  request: { readonly url: string; readonly init: RequestInit },
  policy: RetryPolicy,
): Promise<Response> {
  const attempt = async (index: number): Promise<Response> => {
    const last = index + 1 >= policy.attempts;
    try {
      const response = await fetcher(request.url, request.init);
      if (!retryable(response.status) || last) return response;
      await response.body?.cancel();
      await policy.sleep(delayFor(response, index, policy));
    } catch (error) {
      if (last) throw error;
      await policy.sleep(delayFor(null, index, policy));
    }
    return attempt(index + 1);
  };
  return attempt(0);
}
