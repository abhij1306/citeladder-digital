import { agencyChangeSchema, type AgencyChange } from "@citeladder/core";
import { saveAgency, type AgencyLogo } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { logoType } from "@/lib/logo";

function logoOf(change: AgencyChange["logo"]): AgencyLogo | null | "keep" | "refused" {
  switch (change.kind) {
    case "keep":
      return "keep";
    case "remove":
      return null;
    case "set": {
      const bytes = Buffer.from(change.base64, "base64");
      const type = logoType(bytes);
      return type === null ? "refused" : { type, bytes };
    }
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

export async function POST(request: Request) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const body = await readJson(request, agencyChangeSchema);
  if (body.kind === "denied") return body.response;
  const logo = logoOf(body.data.logo);
  if (logo === "refused") return problem("invalid", ["logo"]);
  const { name, contact } = body.data;
  await saveAgency(database(), { actor: auth.user.email, name, contact, logo });
  return NextResponse.json({ outcome: "saved" });
}
