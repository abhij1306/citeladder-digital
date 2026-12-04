export const META_ADS_LINK_LABEL = "Opens Meta Ads Manager";

const ADS_MANAGER = "https://adsmanager.facebook.com/adsmanager/manage/campaigns";

export function adsManagerUrl(adAccountId: string, campaignId: string): string {
  const url = new URL(ADS_MANAGER);
  url.searchParams.set("act", adAccountId);
  url.searchParams.set("selected_campaign_ids", campaignId);
  return url.toString();
}
