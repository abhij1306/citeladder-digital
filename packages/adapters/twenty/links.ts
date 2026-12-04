export const TWENTY_LINK_LABEL = "Opens Twenty";

export function personRecordUrl(baseUrl: string, personId: string): string {
  return new URL(`/object/person/${encodeURIComponent(personId)}`, baseUrl).toString();
}

export function segmentViewUrl(baseUrl: string, viewId: string): string {
  const url = new URL("/objects/people", baseUrl);
  url.searchParams.set("viewId", viewId);
  return url.toString();
}
