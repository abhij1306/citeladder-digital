import { DEMO_CLIENT_SLUG, monthSchema } from "@citeladder/core";
import { agencyDetails, clientReport } from "@citeladder/db";
import { problem } from "@/lib/api";
import { clientRequest } from "@/lib/insight-api";
import { reportPdf } from "@/lib/report-pdf";
import { reportFileName, reportView } from "@/lib/reports";

export async function GET(request: Request, context: RouteContext<"/api/c/[client]/reports/[month]/pdf">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const month = monthSchema.safeParse(params.month);
  if (!month.success) return problem("not_found");
  const { db, client } = scoped.scope;
  const [report, agency] = await Promise.all([
    clientReport(db, { clientId: client.id, month: month.data }),
    agencyDetails(db),
  ]);
  if (report === null) return problem("not_found");
  const pdf = await reportPdf(
    {
      clientName: client.name,
      agency,
      summary: report.summary,
      takenOn: report.takenOn,
      sample: client.id === DEMO_CLIENT_SLUG,
      view: reportView(month.data, report),
    },
    process.cwd(),
  );
  const place = new URL(request.url).searchParams.has("open") ? "inline" : "attachment";
  return new Response(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${place}; filename="${reportFileName({ clientName: client.name, month: month.data })}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
