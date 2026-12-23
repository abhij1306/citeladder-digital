import { runwaySettingsSchema } from "@citeladder/core";
import { saveRunway, turnOffRunway } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { refused, secretStore } from "@/lib/secret-entry";

const offSchema = z.strictObject({ on: z.literal(false) });

export async function POST(request: Request) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const body = await readJson(request, runwaySettingsSchema);
  if (body.kind === "denied") return body.response;
  const store = secretStore(process.env);
  if (store.kind === "denied") return store.response;
  const saved = await saveRunway(database(), { box: store.box, settings: body.data, actor: auth.user.email });
  return saved === "saved"
    ? NextResponse.json({ on: true })
    : refused("Paste your Runway API key. None is saved, or the saved one can't be read.");
}

export async function PATCH(request: Request) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const body = await readJson(request, offSchema);
  if (body.kind === "denied") return body.response;
  const off = await turnOffRunway(database(), auth.user.email);
  return off ? NextResponse.json({ on: false }) : problem("not_found");
}
