import { auditPage } from "@citeladder/adapters/page-audit";
import { schema, type Database } from "@citeladder/db";
import { eq } from "drizzle-orm";
import { clientScopedId } from "./competitors.ts";

const DEMO_HOST = "shop.demo.example";
const MOBILE = '<meta name="viewport" content="width=device-width, initial-scale=1">';

const PRODUCT = `<html><head><title>Baby Blanket and Soft Toy Gift Set</title>
<meta property="og:type" content="product">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
${["reviews-app", "popup", "currency", "chat", "theme"].map((name) => `<script src="/assets/${name}.js"></script>`).join("")}
</head><body><h1>Baby Blanket and Soft Toy Gift Set</h1><p>₹1,299</p><button>Add to cart</button>
<p>Soft cotton blanket with a matching rabbit. Gift wrapped. Machine washable at 30 degrees. Made in Karur.</p>
${'<img src="/files/blanket.jpg" alt="">'.repeat(12)}
<form><input name="email" placeholder="Email"><button>Submit</button></form>
<p>Questions? Call 98765 43210</p><a href="/pages/contact">Contact</a></body></html>`;

const OFFER = `<html><head><title>Festive bedding</title>${MOBILE}</head><body><h1>Festive bedding from ₹799</h1>
<p>Quilts, sheets and cushion covers in block prints. Rated 4.5 by 1,820 customers. Free delivery over ₹999 and
7 day returns.</p><a class="btn" href="/collections/festive">Shop now</a><img src="/files/festive.jpg" alt="">
<a href="tel:+919876543210">Call us</a></body></html>`;

const DEMO_PAGES = [
  {
    key: "gift-set",
    path: "/products/baby-blanket-soft-toy-gift-set",
    html: PRODUCT,
    responseMs: 1_940,
    htmlBytes: 612_400,
    checkedAt: "2026-12-03T05:40:00Z",
  },
  {
    key: "festive",
    path: "/pages/festive-bedding",
    html: OFFER,
    responseMs: 310,
    htmlBytes: 148_200,
    checkedAt: "2026-12-02T11:15:00Z",
  },
] as const;

export async function seedDemoPageAudits(db: Database, clientId: string): Promise<number> {
  const [owner] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .orderBy(schema.users.createdAt)
    .limit(1);
  if (owner === undefined) return 0;
  await db.insert(schema.clientSites).values({ clientId, host: DEMO_HOST }).onConflictDoNothing();
  const audits = DEMO_PAGES.map(({ key, path, checkedAt, ...page }) => {
    const url = `https://${DEMO_HOST}${path}`;
    return {
      id: clientScopedId(clientId, `page-audit-${key}`),
      url,
      at: new Date(checkedAt),
      result: auditPage({ ...page, finalUrl: url }, "ecommerce"),
    };
  });
  return db.transaction(async (tx) => {
    const added = await tx
      .insert(schema.pageAudits)
      .values(
        audits.map(({ id, url, at, result }) => ({
          id,
          clientId,
          url,
          status: "done" as const,
          report: result.report,
          requestedBy: owner.id,
          createdAt: at,
          finishedAt: at,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: schema.pageAudits.id });
    const fresh = new Set(added.map((audit) => audit.id));
    const findings = audits
      .filter((audit) => fresh.has(audit.id))
      .flatMap(({ id, result }) =>
        result.findings.map((finding, position) => ({
          ...finding,
          id: clientScopedId(clientId, `page-finding-${id}-${finding.key}`),
          clientId,
          auditId: id,
          position,
        })),
      );
    if (findings.length > 0) await tx.insert(schema.pageFindings).values(findings);
    return added.length;
  });
}
