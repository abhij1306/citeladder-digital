import {
  display,
  formatInr,
  formatInrCell,
  formatInrCompact,
  LEAD_STAGE_NAMES,
  type Display,
  type LeadOrigin,
  type LeadStage,
} from "@citeladder/core";
import type { LeadBoard, LeadCampaignRow, LeadChannel, LeadHomeData, LeadKpis, LeadTruthData } from "@citeladder/db";
import { changeBetween, PLATFORM_LABEL, reviewView, type HomeView, type KpiView } from "./home";
import { overClaim, type ClaimBar, type OverClaim } from "./revenue";
import { CHANNEL_LOOK, formatCount, money, type InsightWindow } from "./insights";

type Outcomes = Pick<LeadKpis, "leads" | "qualified" | "customers">;
type ChannelRow = Extract<LeadChannel, { kind: "channel" }>;

export type LeadFigures = {
  readonly spend: Display;
  readonly claimed: Display;
  readonly leads: string;
  readonly qualified: string;
  readonly customers: string;
  readonly revenue: Display;
  readonly costPerLead: Display;
  readonly costPerQualified: Display;
  readonly costPerCustomer: Display;
};
export type LeadFigureRow = { readonly key: string; readonly label: string; readonly figures: LeadFigures };

export type LeadsView = {
  readonly kpis: readonly KpiView[];
  readonly stages: readonly { readonly stage: LeadStage; readonly label: string; readonly leads: string }[];
  readonly channels: readonly LeadFigureRow[];
  readonly valueNote: string;
  readonly unmatched: {
    readonly total: number;
    readonly rows: readonly { readonly key: string; readonly label: string; readonly leads: string }[];
  };
  readonly campaigns: readonly (LeadFigureRow & { readonly channel: string })[];
};

const ORIGIN_LABELS: Readonly<Record<LeadOrigin, string>> = {
  organic: "Organic search",
  direct: "Direct",
  referral: "Other referrals",
  email: "Email, no campaign",
  whatsapp: "WhatsApp, no campaign",
  social: "Social, no campaign",
  ai_assistant: "AI assistants (ChatGPT, Perplexity)",
  offline: "Offline: walk-ins, calls and events",
  other: "Other sources",
  not_recorded: "Source not recorded",
};

const PLATFORM_CHANNEL = {
  meta: "meta_ads",
  google: "google_ads",
  whatsapp: "whatsapp",
  email: "email",
  social: "social",
} as const;

const UNPRICED: ReadonlySet<string> = new Set(["email", "social"]);
const CLAIMING: ReadonlySet<string> = new Set(["meta_ads", "google_ads"]);

export function costPer(spendPaise: number | null, outcomes: number): number | null {
  return spendPaise === null || outcomes === 0 ? null : Math.round(spendPaise / outcomes);
}

function customerValue(row: Pick<LeadKpis, "customers" | "revenuePaise">): Display {
  if (row.customers === 0) return { kind: "absent", reason: "not_applicable" };
  return display(row.revenuePaise, { format: formatInrCell, whenNull: "not_set" });
}

function figures(
  row: Pick<ChannelRow, "spendPaise" | "claimedLeads" | "revenuePaise"> & Outcomes,
  channel: string,
): LeadFigures {
  const noSpend = UNPRICED.has(channel) ? "not_applicable" : "not_measured";
  const cost = (outcomes: number) =>
    money(costPer(row.spendPaise, outcomes), outcomes === 0 ? "not_applicable" : noSpend);
  return {
    spend: money(row.spendPaise, noSpend),
    claimed: display(row.claimedLeads, {
      format: (claimed) => formatCount(Math.round(claimed)),
      whenNull: CLAIMING.has(channel) ? "not_measured" : "not_applicable",
    }),
    leads: formatCount(row.leads),
    qualified: formatCount(row.qualified),
    customers: formatCount(row.customers),
    revenue: customerValue(row),
    costPerLead: cost(row.leads),
    costPerQualified: cost(row.qualified),
    costPerCustomer: cost(row.customers),
  };
}

export function leadKpis(kpis: LeadKpis, window: InsightWindow): KpiView[] {
  const cost = (paise: number | null, outcomes: number) =>
    display(paise, {
      format: formatInr,
      whenNull: outcomes === 0 ? "not_applicable" : "not_measured",
    });
  const basis = `Spend ÷ leads from channels with known spend, ${window.label}.`;
  return [
    {
      label: "Leads",
      value: { kind: "shown", text: formatCount(kpis.leads) },
      hint: `Leads created ${window.during} in the client's own records.`,
    },
    {
      label: "Cost per lead",
      value: cost(kpis.costPerLeadPaise, kpis.pricedLeads),
      hint: `${basis} That covers ${formatCount(kpis.pricedLeads)} of ${formatCount(kpis.leads)} leads.`,
    },
    {
      label: "Cost per qualified lead",
      value: cost(kpis.costPerQualifiedLeadPaise, kpis.pricedQualified),
      hint: `Spend ÷ those leads that are qualified so far: ${formatCount(kpis.pricedQualified)}. Recent leads may still qualify.`,
    },
    {
      label: "Cost per customer",
      value: cost(kpis.costPerCustomerPaise, kpis.pricedCustomers),
      hint: `Spend ÷ those leads that became customers so far: ${formatCount(kpis.pricedCustomers)}. Recent leads may still buy.`,
    },
  ];
}

function campaignRow(row: LeadCampaignRow): LeadsView["campaigns"][number] {
  const channel = PLATFORM_CHANNEL[row.platform];
  return {
    key: `${row.platform}:${row.campaignId}`,
    label: row.name,
    channel: CHANNEL_LOOK[channel].label,
    figures: figures(row, channel),
  };
}

export function leadChannelRows(channels: readonly LeadChannel[]): LeadFigureRow[] {
  return channels
    .filter((row): row is ChannelRow => row.kind === "channel")
    .map((row) => ({ key: row.source, label: CHANNEL_LOOK[row.source].label, figures: figures(row, row.source) }));
}

export function leadsWithoutChannel(channels: readonly LeadChannel[]): LeadsView["unmatched"] {
  const rows = channels
    .filter((row) => row.kind === "unmatched")
    .toSorted((left, right) => right.leads - left.leads || left.source.localeCompare(right.source));
  return {
    total: rows.reduce((sum, row) => sum + row.leads, 0),
    rows: rows.map((row) => ({
      key: row.source,
      label: ORIGIN_LABELS[row.source],
      leads: formatCount(row.leads),
    })),
  };
}

export function valueNote({ customers, valuedCustomers }: LeadKpis): string {
  if (customers === 0) return "No customers yet from these leads.";
  return `Revenue adds up the customers whose value is recorded: ${formatCount(valuedCustomers)} of ${formatCount(customers)}.`;
}

export function leadsView(board: LeadBoard, window: InsightWindow): LeadsView {
  return {
    kpis: leadKpis(board.kpis, window),
    stages: board.stages.map((row) => ({
      stage: row.stage,
      label: LEAD_STAGE_NAMES[row.stage],
      leads: formatCount(row.leads),
    })),
    channels: leadChannelRows(board.channels),
    valueNote: valueNote(board.kpis),
    unmatched: leadsWithoutChannel(board.channels),
    campaigns: board.campaigns.map(campaignRow),
  };
}

export type LeadHomeView = {
  readonly kpis: readonly KpiView[];
  readonly review: HomeView["review"];
  readonly running: HomeView["running"];
  readonly channels: readonly LeadFigureRow[];
  readonly valueNote: string;
};

function homeKpis({ kpis, previousLeads }: LeadHomeData, window: InsightWindow): KpiView[] {
  const [leads, costPerLead] = leadKpis(kpis, window);
  const change = changeBetween({ now: kpis.leads, before: previousLeads });
  const compared = change === undefined ? "" : ` Change compared with ${window.previousName}.`;
  return [
    ...(leads === undefined
      ? []
      : [{ ...leads, hint: `${leads.hint}${compared}`, ...(change === undefined ? {} : { change }) }]),
    {
      label: "Spend",
      value: display(kpis.spendPaise, { format: formatInrCompact, whenNull: "not_measured" }),
      hint: `Ads plus message fees, ${window.label}.`,
    },
    ...(costPerLead === undefined ? [] : [costPerLead]),
    {
      label: "Customers",
      value: { kind: "shown", text: formatCount(kpis.customers) },
      hint: `Leads created ${window.during} that became customers so far. Recent leads may still buy.`,
    },
  ];
}

export function leadHomeView(data: LeadHomeData, window: InsightWindow): LeadHomeView {
  return {
    kpis: homeKpis(data, window),
    review: reviewView(data.review),
    running: data.running.map((campaign) => ({
      key: `${campaign.platform}:${campaign.campaignId}`,
      channel: PLATFORM_LABEL[campaign.platform],
      name: campaign.name,
      result: { kind: "shown", text: formatCount(campaign.leads) },
    })),
    channels: leadChannelRows(data.channels),
    valueNote: valueNote(data.kpis),
  };
}

export type LeadClaimRow = LeadFigureRow & { readonly overClaim: OverClaim };

export type LeadTruthView = {
  readonly kpis: readonly KpiView[];
  readonly chart: {
    readonly bars: readonly ClaimBar[];
    readonly claimedTotal: Display;
    readonly matchedTotal: string;
    readonly description: string;
  };
  readonly table: readonly LeadClaimRow[];
  readonly unmatched: LeadsView["unmatched"];
  readonly valueNote: string;
};

function claimSentence(row: ChannelRow): string {
  const { label } = CHANNEL_LOOK[row.source];
  const recorded = `${formatCount(row.leads)} in the client's records`;
  if (row.claimedLeads === null) return `${label} is not reported by the platform; ${recorded}.`;
  return `${label} claimed ${formatCount(Math.round(row.claimedLeads))} leads, ${recorded}.`;
}

function truthKpis(kpis: LeadKpis, window: InsightWindow): KpiView[] {
  return [
    {
      label: "Leads recorded",
      value: { kind: "shown", text: formatCount(kpis.leads) },
      hint: `Leads created ${window.during} in the client's own records. Source of truth.`,
    },
    {
      label: "Claimed by platforms",
      value: display(kpis.claimedLeads, {
        format: (claimed) => `${formatCount(Math.round(claimed))} leads`,
        whenNull: "not_measured",
      }),
      hint: `Sum of what Meta and Google report, ${window.label}.`,
    },
    {
      label: "Over-claimed (estimate)",
      value: display(kpis.overClaimedLeads, {
        format: (leads) => `${formatCount(leads)} leads`,
        whenNull: "not_measured",
      }),
      hint: `Leads Meta and Google claim minus recorded leads matched to them, ${window.label}. An estimate, not proof that two platforms claimed the same lead.`,
    },
    {
      label: "Revenue from customers",
      value: display(kpis.customers === 0 ? null : kpis.revenuePaise, {
        format: formatInrCompact,
        whenNull: kpis.customers === 0 ? "not_applicable" : "not_set",
      }),
      hint: valueNote(kpis),
    },
  ];
}

export function leadTruthView({ kpis, channels }: LeadTruthData, window: InsightWindow): LeadTruthView {
  const rows = channels.filter((row): row is ChannelRow => row.kind === "channel");
  return {
    kpis: truthKpis(kpis, window),
    chart: {
      bars: rows.map((row) => ({
        channel: CHANNEL_LOOK[row.source].label,
        claimed: row.claimedLeads,
        matched: row.leads,
      })),
      claimedTotal: display(kpis.claimedLeads, {
        format: (claimed) => formatCount(Math.round(claimed)),
        whenNull: "not_measured",
      }),
      matchedTotal: formatCount(rows.reduce((sum, row) => sum + row.leads, 0)),
      description: rows.map(claimSentence).join(" "),
    },
    table: rows.map((row) => ({
      key: row.source,
      label: CHANNEL_LOOK[row.source].label,
      figures: figures(row, row.source),
      overClaim: overClaim({ claimed: row.claimedLeads, recorded: row.leads }),
    })),
    unmatched: leadsWithoutChannel(channels),
    valueNote: valueNote(kpis),
  };
}
