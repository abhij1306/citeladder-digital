import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AUTH, mockApp } from "../testing.ts";

const url = "/shopify/admin/api/2026-10/graphql.json";
const ask = (query: string, variables: Readonly<Record<string, unknown>> = {}) => ({
  headers: AUTH.shopify,
  json: { query, variables },
});
const pageSchema = z.object({
  data: z.object({
    orders: z.object({
      nodes: z.array(z.object({ id: z.string() })),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string() }),
    }),
  }),
});

describe("shopify GraphQL mock", () => {
  it("refuses a request without a token and an unknown app", async () => {
    const { send } = mockApp();
    const anonymous = await send(url, { ...ask("query Shop { shop { name } }"), headers: {} });
    expect(anonymous.status).toBe(401);
    const signIn = (clientId: string) =>
      send("/shopify/admin/oauth/access_token", {
        headers: {},
        json: { grant_type: "client_credentials", client_id: clientId, client_secret: "secret" },
      });
    expect((await signIn("unknown")).status).toBe(400);
    expect((await signIn("app")).body).toMatchObject({ access_token: "shpat_mock_access" });
  });

  it("pages orders by cursor and refuses a query that costs too much", async () => {
    const { send } = mockApp();
    const read = async (after: string | null) =>
      pageSchema.parse((await send(url, ask("query Orders { orders }", { first: 1, after }))).body).data.orders;
    const first = await read(null);
    expect(first.pageInfo.hasNextPage).toBe(true);
    const second = await read(first.pageInfo.endCursor);
    expect(second.nodes).toHaveLength(1);
    expect(second.nodes).not.toEqual(first.nodes);
    const costly = await send(url, ask("query Orders { orders }", { first: 250 }));
    expect(costly.body).toMatchObject({ errors: [{ extensions: { code: "MAX_COST_EXCEEDED" } }] });
  });
});
