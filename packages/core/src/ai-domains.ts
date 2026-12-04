export const AI_ASSISTANT_DOMAINS = [
  "chatgpt.com",
  "perplexity.ai",
  "gemini.google.com",
  "copilot.microsoft.com",
  "claude.ai",
] as const;

function hostOf(referrer: string): string {
  const trimmed = referrer.trim().toLowerCase();
  try {
    return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`).hostname;
  } catch {
    return trimmed;
  }
}

export function isAiAssistantDomain(referrer: string): boolean {
  const host = hostOf(referrer).replace(/\.$/, "");
  return AI_ASSISTANT_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
