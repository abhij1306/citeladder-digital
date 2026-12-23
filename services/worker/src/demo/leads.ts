import { addDays, daysInSpan, inBatches, type LeadStage } from "@citeladder/core";
import { cleanTablesFor, schema, type CleanTables, type Database } from "@citeladder/db";

const FIRST_DAY = "2026-09-01";
const LAST_DAY = "2026-11-30";
const CYCLE_START = "2026-10-20";
const CYCLE_DAYS = 28;
const NEWEST_CYCLE = 1;
const NEWEST_QUALIFIED_SHARE = 0.4;
const PAISE_PER_RUPEE = 100;
const HOUR_MS = 3_600_000;

type Lead = CleanTables["leads"]["$inferInsert"];
type Trail = Pick<Lead, "campaignId" | "utmSource" | "utmMedium" | "utmCampaign" | "referrerDomain" | "sourceLabel">;
type Ad = {
  readonly platform: "meta" | "google";
  readonly campaignId: string;
  readonly name: string;
  readonly status: string;
  readonly utmCampaign: string | null;
  readonly creative: string;
  readonly format: string;
  readonly spendPaise: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly claimed: number;
  readonly lostBudget: number | null;
};
type Source = {
  readonly key: string;
  readonly leads: number;
  readonly qualified: number;
  readonly trail: Trail;
  readonly ad: Ad | null;
};
type Day = { readonly date: string; readonly cycle: number; readonly position: number };

const SOURCES: readonly Source[] = [
  {
    key: "form",
    leads: 40,
    qualified: 14,
    trail: { campaignId: "120000001001" },
    ad: {
      platform: "meta",
      campaignId: "120000001001",
      name: "Kitchen lead form",
      status: "live",
      utmCampaign: null,
      creative: "Kitchen tour video",
      format: "video",
      spendPaise: 250_000,
      impressions: 9_000,
      clicks: 120,
      claimed: 60,
      lostBudget: null,
    },
  },
  {
    key: "wardrobe",
    leads: 30,
    qualified: 6,
    trail: { utmSource: "facebook", utmMedium: "paid", utmCampaign: "wardrobe-visit" },
    ad: {
      platform: "meta",
      campaignId: "120000001002",
      name: "Wardrobe landing page",
      status: "live",
      utmCampaign: "wardrobe-visit",
      creative: "Wardrobe before and after",
      format: "image",
      spendPaise: 150_000,
      impressions: 6_000,
      clicks: 70,
      claimed: 31,
      lostBudget: null,
    },
  },
  {
    key: "search",
    leads: 20,
    qualified: 12,
    trail: { utmSource: "google", utmMedium: "cpc", utmCampaign: "modular-kitchen" },
    ad: {
      platform: "google",
      campaignId: "5000001001",
      name: "Search: modular kitchen",
      status: "live",
      utmCampaign: "modular-kitchen",
      creative: "Modular kitchen in 30 days",
      format: "search",
      spendPaise: 100_000,
      impressions: 1_300,
      clicks: 60,
      claimed: 22,
      lostBudget: 0.22,
    },
  },
  { key: "organic", leads: 9, qualified: 4, trail: { utmSource: "google", utmMedium: "organic" }, ad: null },
  { key: "showroom", leads: 7, qualified: 4, trail: { sourceLabel: "Walk-in" }, ad: null },
  { key: "referral", leads: 5, qualified: 3, trail: { referrerDomain: "homes-directory.example" }, ad: null },
  { key: "unknown", leads: 4, qualified: 1, trail: {}, ad: null },
];

const LANDING_PAGES = [
  { path: "/", sessions: 46, starts: 0.1, enquiries: 0.02 },
  { path: "/modular-kitchens", sessions: 78, starts: 0.16, enquiries: 0.045 },
  { path: "/wardrobes", sessions: 64, starts: 0.12, enquiries: 0.02 },
  { path: "/book-a-visit", sessions: 31, starts: 0.38, enquiries: 0.14 },
] as const;
const DEVICES = [
  { device: "mobile", share: 0.74, form: 0.85 },
  { device: "desktop", share: 0.26, form: 1.4 },
] as const;

const CYCLE_SHARE: ReadonlyMap<number, number> = new Map([
  [-2, 0.65],
  [-1, 0.8],
]);
const QUALIFIED_STAGES: readonly LeadStage[] = ["won", "opportunity", "qualified", "won", "lost"];
const OPEN_STAGES: readonly LeadStage[] = ["contacted", "lost", "contacted", "new"];

function daysOf(span: { readonly from: string; readonly to: string }): Day[] {
  return Array.from({ length: daysInSpan(span) }, (_, offset) => {
    const date = addDays(span.from, offset);
    const sinceStart = (Date.parse(date) - Date.parse(CYCLE_START)) / (24 * HOUR_MS);
    const cycle = Math.floor(sinceStart / CYCLE_DAYS);
    return { date, cycle, position: sinceStart - cycle * CYCLE_DAYS };
  });
}

function spread({ total, step, steps }: { readonly total: number; readonly step: number; readonly steps: number }) {
  return Math.floor(((step + 1) * total) / steps) - Math.floor((step * total) / steps);
}

function inCycle({ total, cycle }: { readonly total: number; readonly cycle: number }): number {
  return Math.round(total * (CYCLE_SHARE.get(cycle) ?? 1));
}

function outcome(input: { readonly qualified: boolean; readonly order: number; readonly newest: boolean }) {
  const stages = input.qualified ? QUALIFIED_STAGES : OPEN_STAGES;
  const stage = stages[input.order % stages.length] ?? "new";
  if (!input.newest) return stage;
  return input.qualified ? "qualified" : "new";
}

function leadsOf(source: Source, day: Day): Lead[] {
  const total = inCycle({ total: source.leads, cycle: day.cycle });
  const newest = day.cycle === NEWEST_CYCLE;
  const due = Math.round(inCycle({ total: source.qualified, cycle: day.cycle }) * (newest ? NEWEST_QUALIFIED_SHARE : 1));
  const first = Math.floor((day.position * total) / CYCLE_DAYS);
  return Array.from({ length: spread({ total, step: day.position, steps: CYCLE_DAYS }) }, (_, index) => {
    const order = first + index;
    const qualified = spread({ total: due, step: order, steps: total }) === 1;
    const qualifiedOrder = Math.floor((order * due) / total);
    const stage = outcome({ qualified, order: qualified ? qualifiedOrder : order, newest });
    const createdAt = new Date(Date.parse(`${day.date}T10:00:00+05:30`) + (order % 9) * HOUR_MS);
    const won = stage === "won";
    const valueRupees = 280_000 + ((order * 37) % 12) * 30_000;
    return {
      recordSource: "csv",
      leadRef: `${source.key}-${day.cycle + 3}-${order + 1}`,
      createdAt,
      stage,
      qualified,
      qualifiedAt: qualified ? new Date(createdAt.getTime() + 48 * HOUR_MS) : null,
      wonAt: won ? new Date(createdAt.getTime() + 240 * HOUR_MS) : null,
      valuePaise: won && order % 5 !== 4 ? valueRupees * PAISE_PER_RUPEE : null,
      ...source.trail,
    };
  });
}

function adDay(ad: Ad, day: Day): CleanTables["adDaily"]["$inferInsert"] {
  const total = inCycle({ total: ad.claimed, cycle: day.cycle });
  const claimed = spread({ total, step: day.position, steps: CYCLE_DAYS });
  return {
    platform: ad.platform,
    campaignId: ad.campaignId,
    adId: `${ad.campaignId}-ad`,
    date: day.date,
    spendPaise: ad.spendPaise,
    impressions: ad.impressions,
    clicks: ad.clicks,
    platformOrders: ad.platform === "google" ? claimed : 0,
    platformRevenuePaise: 0,
    platformLeads: ad.platform === "meta" ? claimed : null,
    impressionShareLostBudget: ad.lostBudget,
  };
}

function landingRows({ date }: Day): CleanTables["landingPageEventsDaily"]["$inferInsert"][] {
  return LANDING_PAGES.flatMap((page) =>
    DEVICES.flatMap(({ device, share, form }) => {
      const sessions = Math.round(page.sessions * share);
      const row = { date, landingPage: page.path, device };
      return [
        { ...row, event: "session" as const, sessions },
        { ...row, event: "form_start" as const, sessions: Math.round(sessions * page.starts * form) },
        { ...row, event: "generate_lead" as const, sessions: Math.round(sessions * page.enquiries * form) },
      ];
    }),
  );
}

const CONNECTIONS = [
  { kind: "google_ads", externalRef: "234-567-8901", method: "airbyte+mcp", scopes: ["read", "assets"] },
  { kind: "meta_ads", externalRef: "act_2345678901", method: "airbyte+mcp", scopes: ["read", "manage"] },
  { kind: "ga4", externalRef: "properties/300000002", method: "mcp", scopes: ["read"] },
] as const satisfies readonly Omit<typeof schema.connections.$inferInsert, "clientId">[];

async function seedConnections(db: Database, clientId: string): Promise<void> {
  const lastSyncAt = new Date();
  await db
    .insert(schema.connections)
    .values(
      CONNECTIONS.map((row) => ({ ...row, scopes: [...row.scopes], clientId, state: "healthy" as const, lastSyncAt })),
    )
    .onConflictDoUpdate({
      target: [schema.connections.clientId, schema.connections.kind, schema.connections.externalRef],
      set: { state: "healthy", lastSyncAt, lastError: null },
    });
}

export async function seedDemoLeads(db: Database, clientId: string): Promise<{ readonly leads: number }> {
  const tables = cleanTablesFor(clientId);
  const days = daysOf({ from: FIRST_DAY, to: LAST_DAY });
  const ads = SOURCES.flatMap((source) => (source.ad === null ? [] : [source.ad]));
  await seedConnections(db, clientId);
  return db.transaction(async (tx) => {
    await tx
      .insert(tables.campaigns)
      .values(
        ads.map((ad) => ({
          platform: ad.platform,
          campaignId: ad.campaignId,
          name: ad.name,
          status: ad.status,
          dailyBudgetPaise: ad.spendPaise,
          utmCampaign: ad.utmCampaign,
        })),
      )
      .onConflictDoNothing();
    await tx
      .insert(tables.creatives)
      .values(
        ads.map((ad) => ({
          platform: ad.platform,
          creativeId: `${ad.campaignId}-ad`,
          name: ad.creative,
          format: ad.format,
          channel: ad.platform === "meta" ? ("meta_ads" as const) : ("google_ads" as const),
          firstSeen: FIRST_DAY,
        })),
      )
      .onConflictDoNothing();
    await tx
      .insert(tables.adDaily)
      .values(ads.flatMap((ad) => days.map((day) => adDay(ad, day))))
      .onConflictDoNothing();
    await tx
      .insert(tables.creativeDaily)
      .values(
        ads.flatMap((ad) =>
          days.map(({ date }) => ({
            platform: ad.platform,
            creativeId: `${ad.campaignId}-ad`,
            date,
            spendPaise: ad.spendPaise,
            impressions: ad.impressions,
            clicks: ad.clicks,
            ctr: ad.clicks / ad.impressions,
          })),
        ),
      )
      .onConflictDoNothing();
    await inBatches(days.flatMap(landingRows), async (batch) => {
      await tx.insert(tables.landingPageEventsDaily).values(batch).onConflictDoNothing();
      return [];
    });
    const added = await inBatches(
      SOURCES.flatMap((source) => days.flatMap((day) => leadsOf(source, day))),
      (batch) =>
        tx.insert(tables.leads).values(batch).onConflictDoNothing().returning({ leadRef: tables.leads.leadRef }),
    );
    return { leads: added.length };
  });
}
