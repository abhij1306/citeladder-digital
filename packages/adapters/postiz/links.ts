import { withSlash } from "./adapter.ts";

export const POSTIZ_LINK_LABEL = "Opens Postiz";

export function postEditorUrl(baseUrl: string, postId: string): string {
  return new URL(`p/${encodeURIComponent(postId)}?share=true`, withSlash(baseUrl)).toString();
}
