export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type RetryPolicy = {
  readonly attempts: number;
  readonly baseDelayMs: number;
  readonly sleep: (ms: number) => Promise<void>;
};

export const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const DEFAULT_RETRY: RetryPolicy = { attempts: 5, baseDelayMs: 500, sleep: defaultSleep };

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

function delayFor(response: Response | null, attempt: number, policy: RetryPolicy): number {
  const header = Number(response?.headers.get("retry-after") ?? Number.NaN);
  return Number.isFinite(header) && header >= 0 ? header * 1_000 : policy.baseDelayMs * 2 ** attempt;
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
      await policy.sleep(delayFor(response, index, policy));
    } catch (error) {
      if (last) throw error;
      await policy.sleep(delayFor(null, index, policy));
    }
    return attempt(index + 1);
  };
  return attempt(0);
}
