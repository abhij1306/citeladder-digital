import type { CallToolResult } from "@modelcontextprotocol/server";

export function toolResult(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

export function toolError(data: Record<string, unknown>): CallToolResult {
  return { ...toolResult(data), isError: true };
}
