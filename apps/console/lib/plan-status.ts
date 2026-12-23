import type { PlanStatus } from "@citeladder/core";
import type { Look } from "./actions";

export const PLAN_STATUS_LOOK: Readonly<Record<PlanStatus, Look>> = {
  planned: { tone: "neutral", word: "Planned" },
  in_progress: { tone: "info", word: "In progress" },
  done: { tone: "positive", word: "Done" },
  dropped: { tone: "neutral", word: "Dropped" },
};
