import { CHECK_KEYS, type BusinessModel, type CheckKey } from "./domain.ts";

export type Thresholds = Readonly<Record<string, number>>;

export type CheckDefaults = {
  readonly scheduleCron: string;
  readonly tokenBudget: number;
  readonly thresholds: Thresholds;
};

export const SCHEDULE_TIMEZONE = "Asia/Kolkata";
export const DEFAULT_TOKEN_BUDGET = 150_000;
export const HOURLY_TOKEN_BUDGET = 30_000;

export const CHECK_DEFAULTS: Readonly<Record<CheckKey, CheckDefaults>> = {
  revenue_truth: {
    scheduleCron: "0 6 * * 1",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: {
      claim_excess_pct: 25,
      claim_excess_days: 14,
      matched_return_gap_x: 1,
      lost_impression_share_budget_pct: 20,
    },
  },
  profit_by_product: {
    scheduleCron: "0 6 * * *",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: { negative_margin_days: 14, low_stock_units: 10, return_rate_pct: 15 },
  },
  feed_audit: {
    scheduleCron: "0 6 * * 3",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: { price_mismatch_paise: 1, listing_price_gap_pct: 10, min_bullet_points: 3, min_images: 4 },
  },
  paid_vs_ai_answers: {
    scheduleCron: "0 6 * * 4",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: { organic_rank: 1, named_mention_pct: 40, weak_mention_pct: 10, visibility_weeks: 4 },
  },
  creative_fatigue: {
    scheduleCron: "0 6 * * *",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: { ctr_drop_pct: 30, ctr_window_days: 14, min_spend_share_pct: 20, dominant_spend_share_pct: 50 },
  },
  customer_voice_copy: {
    scheduleCron: "0 6 1 * *",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: { min_pages: 5, sales_window_days: 30 },
  },
  lifecycle_gaps: {
    scheduleCron: "0 6 * * 5",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: {
      min_reachable_contacts: 500,
      flow_conversion_vs_median: 0.5,
      median_window_days: 30,
      recent_window_days: 7,
    },
  },
  budget_anomalies: {
    scheduleCron: "0 * * * *",
    tokenBudget: HOURLY_TOKEN_BUDGET,
    thresholds: { move_pct: 50, median_window_days: 14 },
  },
  incrementality_plan: {
    scheduleCron: "0 6 1 1,4,7,10 *",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: { min_history_weeks: 104, min_channel_spend_share_pct: 20, share_window_days: 91 },
  },
  competitor_ads: {
    scheduleCron: "0 7 * * 1",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: {
      long_runner_days: 30,
      new_angle_days: 90,
      tested_variants: 5,
      tested_window_days: 14,
      gap_min_competitors: 3,
      recheck_days: 7,
      max_briefs: 2,
    },
  },
  marketplace_ads: {
    scheduleCron: "30 6 * * *",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: {
      window_days: 14,
      min_term_spend_paise: 30000,
      low_cover_days: 7,
      budget_capped_share_pct: 90,
      capped_acos_margin_pct: 50,
    },
  },
  stock_cover: {
    scheduleCron: "0 7 * * *",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: { window_days: 14, low_cover_days: 10, min_units: 5 },
  },
  lead_truth: {
    scheduleCron: "0 6 * * 1",
    tokenBudget: DEFAULT_TOKEN_BUDGET,
    thresholds: {
      window_days: 28,
      settle_days: 14,
      claim_excess_pct: 25,
      min_claimed_leads: 20,
      min_qualified: 5,
      qualified_cost_gap_x: 2,
      lost_impression_share_budget_pct: 20,
    },
  },
};

export function thresholdsFor(checkKey: CheckKey, stored: Thresholds): Thresholds {
  return { ...CHECK_DEFAULTS[checkKey].thresholds, ...stored };
}

export const CHECK_NAMES: Readonly<Record<CheckKey, string>> = {
  revenue_truth: "Revenue truth",
  profit_by_product: "Profit by product",
  feed_audit: "Feed and listing audit",
  paid_vs_ai_answers: "Paid vs AI answers",
  creative_fatigue: "Creative fatigue",
  customer_voice_copy: "Customer voice to copy",
  lifecycle_gaps: "Lifecycle gaps",
  budget_anomalies: "Budget pacing and anomalies",
  incrementality_plan: "Incrementality plan",
  competitor_ads: "Competitor ads",
  marketplace_ads: "Marketplace ads",
  stock_cover: "Stock cover",
  lead_truth: "Lead truth",
};

export const CHECKS_FOR: Readonly<Record<BusinessModel, readonly CheckKey[]>> = {
  ecommerce: CHECK_KEYS.filter((key) => key !== "lead_truth"),
  lead_gen: ["lead_truth", "paid_vs_ai_answers", "creative_fatigue", "budget_anomalies", "competitor_ads"],
};
