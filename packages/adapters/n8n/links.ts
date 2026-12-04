export const N8N_LINK_LABEL = "Opens n8n";

function withSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

export function workflowCanvasUrl(baseUrl: string, workflowId: string): string {
  return new URL(`workflow/${encodeURIComponent(workflowId)}`, withSlash(baseUrl)).toString();
}

export function flowWebhookUrl(webhookBaseUrl: string, path: string): string {
  return new URL(`webhook/${encodeURIComponent(path)}`, withSlash(webhookBaseUrl)).toString();
}
