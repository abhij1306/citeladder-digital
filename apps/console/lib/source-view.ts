import {
  SOURCE_KIND,
  SOURCE_TEST_STATES,
  sourceOfKind,
  testPassed,
  type BusinessModel,
  type DirectSource,
  type SourceTestStep,
} from "@citeladder/core";
import type { ConnectionRow, DirectSourceRow } from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { z } from "zod";
import { shortDate, shortDateTime } from "./settings";
import { SOURCE_FORMS } from "./source-forms";

export const sourceAnswerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tested"),
    steps: z.array(z.object({ name: z.string(), state: z.enum(SOURCE_TEST_STATES), detail: z.string() })),
  }),
  z.object({ kind: z.literal("pending") }),
  z.object({ kind: z.literal("not_tested") }),
]);
export type SourceAnswer = z.infer<typeof sourceAnswerSchema>;

export const STEP_LOOK: Readonly<Record<SourceTestStep["state"], { readonly tone: BadgeTone; readonly word: string }>> =
  {
    ok: { tone: "positive", word: "Passed" },
    warning: { tone: "warning", word: "Check" },
    failed: { tone: "negative", word: "Failed" },
  };

type Status = {
  readonly tone: BadgeTone;
  readonly word: string;
  readonly detail: string;
  readonly settled: boolean;
};

export type StoredSource = {
  readonly account: string;
  readonly signIn: string;
  readonly setOn: string;
  readonly testedAt: string | null;
  readonly steps: readonly SourceTestStep[];
};

export type SourceView = {
  readonly source: DirectSource;
  readonly name: string;
  readonly status: Status;
  readonly stored: StoredSource | null;
};

export type SourceFacts = {
  readonly connections: readonly ConnectionRow[];
  readonly direct: readonly DirectSourceRow[];
  readonly records: ReadonlyMap<DirectSource, number>;
  readonly timeZone: string;
};

const count = (value: number) => value.toLocaleString("en-IN");

function directStatus(row: DirectSourceRow, facts: SourceFacts): Status {
  const records = count(facts.records.get(row.source) ?? 0);
  const settled = row.pulledAt !== null;
  if (row.test === null) return { tone: "info", word: "Testing", detail: "The test is running", settled };
  if (!testPassed(row.test)) {
    const step = row.test.steps.find((entry) => entry.state === "failed");
    const detail = step === undefined ? "The test did not finish" : `${step.name}: ${step.detail}`;
    return { tone: "negative", word: "Test failed", detail, settled: false };
  }
  switch (row.pullState) {
    case "waiting":
      return { tone: "info", word: "Waiting to load", detail: "The load starts in a moment", settled };
    case "running": {
      const detail = [`${records} records so far`, ...(row.pullNote === null ? [] : [row.pullNote])].join(". ");
      return { tone: "info", word: "Loading", detail, settled };
    }
    case "failed":
      return { tone: "negative", word: "Load failed", detail: row.pullNote ?? "The load stopped", settled: false };
    case "done": {
      const at = row.pulledAt === null ? "" : `Loaded ${shortDateTime(row.pulledAt, facts.timeZone)}. `;
      return { tone: "positive", word: "Connected", detail: `${at}${records} records`, settled: true };
    }
    default: {
      const unreachable: never = row.pullState;
      return unreachable;
    }
  }
}

function serverStatus(row: ConnectionRow): Status {
  if (row.state === "healthy") {
    return { tone: "positive", word: "Connected", detail: `${row.externalRef}, through the server`, settled: true };
  }
  if (row.method === "direct") {
    return { tone: "neutral", word: "Disconnected", detail: "Connect it again to load new data", settled: false };
  }
  const detail = row.lastError ?? "Recorded, but no data has arrived. Connect it here to load it";
  return { tone: "warning", word: "No data yet", detail, settled: false };
}

export function sourceView(source: DirectSource, facts: SourceFacts): SourceView {
  const form = SOURCE_FORMS[source];
  const direct = facts.direct.find((row) => row.source === source);
  if (direct !== undefined) {
    const signIn = form.signIns.find((entry) => entry.auth === direct.auth);
    return {
      source,
      name: form.name,
      status: directStatus(direct, facts),
      stored: {
        account: direct.account,
        signIn: signIn?.label ?? direct.auth,
        setOn: shortDate(direct.credentialsSetAt, facts.timeZone),
        testedAt: direct.testedAt === null ? null : shortDateTime(direct.testedAt, facts.timeZone),
        steps: direct.test?.steps ?? [],
      },
    };
  }
  const accounts = facts.connections.filter((row) => row.kind === SOURCE_KIND[source]);
  const recorded = accounts.find((row) => row.state === "healthy") ?? accounts[0];
  const status: Status =
    recorded === undefined
      ? { tone: "neutral", word: "Not connected", detail: "", settled: false }
      : serverStatus(recorded);
  return { source, name: form.name, status, stored: null };
}

export function throughLabel(row: Pick<ConnectionRow, "kind" | "method">, usual: string): string {
  const direct = row.method === "direct" && sourceOfKind(row.kind) !== undefined;
  return direct ? usual.replace("Airbyte", "Direct") : usual;
}

export type SetupStep = SourceView & { readonly why: string };
export type Setup = { readonly steps: readonly SetupStep[]; readonly ready: boolean; readonly intro: string };

const WHY: Readonly<Record<DirectSource, string>> = {
  shopify: "Orders, products, customers and stock",
  facebook_marketing: "Spend and results of Facebook and Instagram ads",
  google_ads: "Spend and results of Google campaigns",
};

const STEPS_FOR: Readonly<Record<BusinessModel, readonly DirectSource[]>> = {
  ecommerce: ["shopify", "facebook_marketing", "google_ads"],
  lead_gen: ["facebook_marketing", "google_ads"],
};

const INTRO: Readonly<Record<BusinessModel, string>> = {
  ecommerce: "Revenue, spend and Actions appear after the store and at least one ad account have loaded.",
  lead_gen: "Spend and Actions appear after at least one ad account has loaded.",
};

export function setupFor(model: BusinessModel, facts: SourceFacts): Setup {
  const steps = STEPS_FOR[model].map((source) => ({ ...sourceView(source, facts), why: WHY[source] }));
  const settled = (source: DirectSource) => steps.some((step) => step.source === source && step.status.settled);
  const store = model !== "ecommerce" || settled("shopify");
  return { steps, intro: INTRO[model], ready: store && (settled("facebook_marketing") || settled("google_ads")) };
}
