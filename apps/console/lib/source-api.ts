import {
  CONNECTION_QUEUE,
  DIRECT_SOURCES,
  TEST_SOURCE_JOB,
  directSourceJobSchema,
  testSourceJobId,
  type DirectSource,
} from "@citeladder/core";
import { directSource, type SwitcherClient } from "@citeladder/db";
import type { NextResponse } from "next/server";
import { z } from "zod";
import { runWaitedJob } from "./agent-queue";
import { authorize, problem } from "./api";
import { database } from "./db";
import { routeClient } from "./settings-api";
import type { SourceAnswer } from "./source-view";

const TEST_WAIT_MS = 25_000;

type Scoped =
  | { readonly kind: "allowed"; readonly client: SwitcherClient; readonly actor: string }
  | { readonly kind: "denied"; readonly response: NextResponse };

export async function adminScope(slug: string): Promise<Scoped> {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth;
  const client = await routeClient(slug);
  return client === undefined
    ? { kind: "denied", response: problem("not_found") }
    : { kind: "allowed", client, actor: auth.user.email };
}

export function routeSource(text: string): DirectSource | null {
  return z.enum(DIRECT_SOURCES).safeParse(text).data ?? null;
}

export async function testAndRead(clientId: string, source: DirectSource): Promise<SourceAnswer> {
  const job = directSourceJobSchema.parse({ clientId, source });
  const ran = await runWaitedJob(
    process.env,
    {
      queue: CONNECTION_QUEUE,
      name: TEST_SOURCE_JOB,
      data: job,
      jobId: testSourceJobId({ ...job, at: new Date() }),
    },
    TEST_WAIT_MS,
  );
  if (ran.kind !== "finished") return { kind: ran.kind === "pending" ? "pending" : "not_tested" };
  const row = await directSource(database(), job);
  return row?.test == null ? { kind: "pending" } : { kind: "tested", steps: row.test.steps };
}
