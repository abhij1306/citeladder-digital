import type { CompetitorAdsBoard } from "@citeladder/db";

export type Competitor = CompetitorAdsBoard["competitors"][number];

export function metaAdLibraryUrl(competitor: Pick<Competitor, "name" | "fbPageId">): string {
  const search =
    competitor.fbPageId === null
      ? { search_type: "keyword_unordered", q: competitor.name }
      : { search_type: "page", view_all_page_id: competitor.fbPageId };
  const query = new URLSearchParams({ active_status: "active", ad_type: "all", country: "ALL", ...search });
  return `https://www.facebook.com/ads/library/?${query.toString()}`;
}

export function googleAdsUrl(competitor: Pick<Competitor, "website">): string | null {
  if (competitor.website === null) return null;
  const domain = new URL(competitor.website).hostname.replace(/^www\./, "");
  const query = new URLSearchParams({ region: "anywhere", domain });
  return `https://adstransparency.google.com/?${query.toString()}`;
}
