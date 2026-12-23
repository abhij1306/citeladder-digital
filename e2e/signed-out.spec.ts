import { expect, test } from "@playwright/test";

const root = "/c/demo_home_textiles";
const sections = [
  "",
  "/actions",
  "/campaigns",
  "/competitor-ads",
  "/contacts",
  "/creatives",
  "/creators",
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
  test(`every client section needs a sign-in: ${visitor.name}`, async ({ request }) => {
    for (const section of sections) {
      const response = await request.get(`${root}${section}`, {
        headers: { cookie: visitor.cookie },
        maxRedirects: 0,
      });
      const body = await response.text();
      expect.soft(response.headers()["location"] ?? body, section).toContain(visitor.landing);
      expect.soft(body, section).not.toContain("₹");
      expect.soft(body, section).not.toContain("Demo Home Textiles");
    }
  });
}
