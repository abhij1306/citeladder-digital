import { decideAction, type Decision } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ACTION_VERBS, approveSchema, declineSchema, doneSchema, type ActionVerb } from "@/lib/action-decision-schema";
import { actionScope } from "@/lib/action-api";
import { authorize, problem, readJson } from "@/lib/api";

const verbSchema = z.enum(ACTION_VERBS);

type Read =
  { readonly kind: "parsed"; readonly decision: Decision } | { readonly kind: "denied"; readonly response: Response };

async function decisionFrom(request: Request, verb: ActionVerb): Promise<Read> {
  switch (verb) {
    case "approve": {
      const body = await readJson(request, approveSchema);
      return body.kind === "denied" ? body : { kind: "parsed", decision: { kind: verb, ...body.data } };
    }
    case "decline": {
      const body = await readJson(request, declineSchema);
      return body.kind === "denied" ? body : { kind: "parsed", decision: { kind: verb, ...body.data } };
    }
    case "done": {
      const body = await readJson(request, doneSchema);
      return body.kind === "denied" ? body : { kind: "parsed", decision: { kind: verb, ...body.data } };
    }
    default: {
      const unreachable: never = verb;
      return unreachable;
    }
  }
}

export async function POST(request: Request, context: RouteContext<"/api/actions/[id]/[verb]">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const params = await context.params;
  const verb = verbSchema.safeParse(params.verb);
  const scope = verb.success ? await actionScope(params.id) : null;
  if (!verb.success || scope === null) return problem("not_found");
  const parsed = await decisionFrom(request, verb.data);
  if (parsed.kind === "denied") return parsed.response;
  const result = await decideAction(
    scope.db,
    {
      ref: { clientId: scope.client.id, actionId: scope.actionId },
      actor: { id: auth.user.id, email: auth.user.email },
      decision: parsed.decision,
    },
    new Date(),
  );
  switch (result) {
    case "recorded":
      return NextResponse.json({ recorded: verb.data });
    case "conflict":
      return problem("conflict");
    case "invalid":
      return problem("invalid", ["edits"]);
    case "unreadable":
      return problem("conflict");
    case "not_found":
      return problem("not_found");
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}
