import { expect, test } from "@playwright/test";

const root = "/c/demo_home_textiles";
const sections = [
  "",
  "/actions",
  "/campaigns",
  "/competitor-ads",
  "/contacts",
  "/creatives",
  "/flows",
  "/marketplaces",
  "/marketplaces/upload",
  "/products",
  "/revenue",
  "/settings",
  "/skills",
];
const visitors = [
  { name: "signed out", cookie: "", landing: "/login" },
  { name: "not a user", cookie: "cl_dev_user=stranger%40example.com", landing: "/forbidden" },
];

for (const visitor of visitors) {
  for (const section of sections) {
    test(`${visitor.name}: ${section === "" ? "/home" : section} needs a sign-in`, async ({ request }) => {
      const response = await request.get(`${root}${section}`, {
        headers: { cookie: visitor.cookie },
        maxRedirects: 0,
      });
      const body = await response.text();
      expect(response.headers()["location"] ?? body).toContain(visitor.landing);
      expect(body).not.toContain("₹");
      expect(body).not.toContain("Demo Home Textiles");
    });
  }
}
