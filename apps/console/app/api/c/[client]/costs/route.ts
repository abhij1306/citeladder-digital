import { productCosts, writeProductCosts, type Database } from "@citeladder/db";
import { NextResponse } from "next/server";
import { readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import {
  costTemplate,
  costUploadSchema,
  parseCostSheet,
  unknownProducts,
  type CostResult,
  type CostSheet,
} from "@/lib/cost-sheet";
import { clientRequest } from "@/lib/insight-api";

export async function GET(_request: Request, context: RouteContext<"/api/c/[client]/costs">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const { db, client } = scoped.scope;
  return new NextResponse(costTemplate(await productCosts(db, client.id)), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${client.id}-cost-sheet.csv"`,
      "cache-control": "no-store",
    },
  });
}

async function saveSheet(
  db: Database,
  upload: { readonly clientId: string; readonly sheet: CostSheet },
): Promise<CostResult> {
  const { sheet } = upload;
  if (sheet.kind === "rejected") return { kind: "rejected", problems: [...sheet.problems] };
  const written = await writeProductCosts(db, { clientId: upload.clientId, costs: sheet.costs });
  return written.kind === "written"
    ? { kind: "saved", updated: written.updated, blank: sheet.blank }
    : { kind: "rejected", problems: unknownProducts(sheet.costs, written.productIds) };
}

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/costs">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, costUploadSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const result = await saveSheet(db, { clientId: client.id, sheet: parseCostSheet(body.data.csv) });
  await audit(db, {
    actor: user.email,
    verb: "product_costs.upload",
    target: `client:${client.id}`,
    payload: result.kind === "saved" ? { updated: result.updated } : { rejected: result.problems.length },
  });
  return NextResponse.json({ result });
}
