export const LISTMONK_LINK_LABEL = "Opens Listmonk";

export function campaignEditorUrl(baseUrl: string, campaignId: string): string {
  return new URL(`/admin/campaigns/${encodeURIComponent(campaignId)}`, baseUrl).toString();
}

export function newCampaignUrl(baseUrl: string): string {
  return new URL("/admin/campaigns/new", baseUrl).toString();
}
