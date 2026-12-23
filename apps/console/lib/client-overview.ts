import { display, formatInr, formatInrCompact, formatLocalDate, type Display } from "@citeladder/core";
import type { ClientOverview } from "@citeladder/db";
import type { BadgeTone, Change } from "@citeladder/ui";
import { changeBetween, revenueChange } from "./home";
import { formatCount, formatTimes } from "./insights";

export type OverviewClient = { readonly id: string; readonly name: string; readonly open: number };

type ResultView = {
  readonly result: Display;
  readonly change?: Change;
  readonly spend: Display;
  readonly efficiency: Display;
};

export type ClientRowView = ResultView & {
  readonly id: string;
  readonly name: string;
  readonly open: number;
  readonly adsThrough: Display;
  readonly status: { readonly tone: BadgeTone; readonly word: string };
};

function statusOf(row: ClientOverview): ClientRowView["status"] {
  if (row.brokenConnections > 0) {
    return {
      tone: "negative",
      word: row.brokenConnections === 1 ? "1 connection down" : `${row.brokenConnections} connections down`,
    };
  }
  if (row.highPriority > 0) return { tone: "warning", word: `${row.highPriority} high priority` };
  if (row.results.model === "ecommerce" && !row.results.hasOrders) return { tone: "neutral", word: "No orders yet" };
  if (row.results.model === "lead_gen" && !row.results.hasLeads) return { tone: "neutral", word: "No leads yet" };
  return { tone: "positive", word: "Nothing urgent" };
}

function shown<T>(value: T | null, format: (value: T) => string): Display {
  return display(value, { format, whenNull: "not_measured" });
}

function resultView(results: ClientOverview["results"]): ResultView {
  switch (results.model) {
    case "ecommerce": {
      const { kpis, previous, hasOrders } = results;
      const change = hasOrders ? revenueChange(kpis, previous) : undefined;
      return {
        result: shown(hasOrders ? kpis.matchedRevenuePaise : null, formatInrCompact),
        ...(change === undefined ? {} : { change }),
        spend: shown(kpis.spendPaise, formatInrCompact),
        efficiency: shown(hasOrders ? kpis.returnOnSpend : null, formatTimes),
      };
    }
    case "lead_gen": {
      const { kpis, previous, hasLeads } = results;
      const change = hasLeads ? changeBetween({ now: kpis.leads, before: previous.leads }) : undefined;
      return {
        result: shown(hasLeads ? kpis.leads : null, (leads) =>
          leads === 1 ? "1 lead" : `${formatCount(leads)} leads`,
        ),
        ...(change === undefined ? {} : { change }),
        spend: shown(kpis.spendPaise, formatInrCompact),
        efficiency: shown(kpis.costPerLeadPaise, (paise) => `${formatInr(paise)} a lead`),
      };
    }
    default: {
      const unreachable: never = results;
      return unreachable;
    }
  }
}

export function clientRows(
  clients: readonly OverviewClient[],
  overviews: readonly ClientOverview[],
): readonly ClientRowView[] {
  const byId = new Map(overviews.map((row) => [row.clientId, row]));
  return clients
    .flatMap((client) => {
      const row = byId.get(client.id);
      return row === undefined ? [] : [{ client, row }];
    })
    .toSorted(
      (a, b) =>
        b.row.brokenConnections - a.row.brokenConnections ||
        b.row.highPriority - a.row.highPriority ||
        a.client.name.localeCompare(b.client.name),
    )
    .map(({ client, row }) => ({
      ...resultView(row.results),
      id: client.id,
      name: client.name,
      open: client.open,
      adsThrough: shown(row.adsThrough, formatLocalDate),
      status: statusOf(row),
    }));
}
