import { capReason, inrPerUsdFromEnv, LIMITS, skillKeySchema, type SkillInputs } from "@citeladder/core";
import type { SkillBoard } from "@citeladder/db";
import { z } from "zod";

export const runBodySchema = z.object({ inputs: z.record(z.string(), z.unknown()).default({}) });

export const historyQuerySchema = z.object({
  skill: skillKeySchema.optional(),
  page: z.coerce.number().int().min(1).max(LIMITS.skillRunPagesMax).default(1),
});

export function inrPerUsd(): number {
  return inrPerUsdFromEnv(process.env);
}

export function boardJson(board: SkillBoard) {
  return {
    skills: board.skills.map((skill) => ({
      key: skill.skillKey,
      title: skill.title,
      description: skill.description,
      inputs: skill.inputs satisfies SkillInputs,
      enabled: skill.enabled,
      last_run: skill.lastRun,
      cost_today_usd_micros: skill.costTodayUsdMicros,
    })),
    cap: {
      spent_today_paise: board.cap.spentPaise,
      cap_paise: board.cap.capPaise,
      blocked: board.blocked,
      reason: board.blocked ? capReason(board.cap) : null,
    },
  };
}
