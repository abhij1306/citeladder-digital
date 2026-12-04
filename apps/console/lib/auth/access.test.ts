import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { verifyAccessJwt } from "./access";
import { authConfigFromEnv, type AccessConfig } from "./config";

const config: AccessConfig = {
  mode: "access",
  issuer: "https://cube27.cloudflareaccess.com",
  audience: "aud-console",
};

describe("Cloudflare Access JWT", () => {
  let keys: JWTVerifyGetKey;
  let sign: (claims: Record<string, unknown>, options?: { issuer?: string; audience?: string }) => Promise<string>;

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    const stranger = await generateKeyPair("RS256");
    const publicJwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" };
    keys = createLocalJWKSet({ keys: [publicJwk] });
    sign = (claims, options = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(options.issuer ?? config.issuer)
        .setAudience(options.audience ?? config.audience)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(claims["forged"] === true ? stranger.privateKey : pair.privateKey);
  });

  it("returns the lower-cased email of a valid token", async () => {
    const token = await sign({ email: "Meera@Cube27.in" });
    expect(await verifyAccessJwt(token, { config, keys })).toBe("meera@cube27.in");
  });

  it.each([
    ["another audience", { email: "a@cube27.in" }, { audience: "other" }],
    ["another team", { email: "a@cube27.in" }, { issuer: "https://evil.cloudflareaccess.com" }],
    ["a token with no email", { sub: "service-token" }, {}],
    ["a token signed by another key", { email: "a@cube27.in", forged: true }, {}],
  ])("refuses %s", async (_name, claims, options) => {
    const token = await sign(claims, options);
    expect(await verifyAccessJwt(token, { config, keys })).toBeUndefined();
  });

  it("refuses a malformed token", async () => {
    expect(await verifyAccessJwt("not-a-jwt", { config, keys })).toBeUndefined();
  });
});

describe("auth mode from the environment", () => {
  it("is dev only when asked for", () => {
    expect(authConfigFromEnv({ AUTH_MODE: "dev" })).toEqual({ mode: "dev" });
  });

  it("defaults to Cloudflare Access and needs its team and audience", () => {
    expect(() => authConfigFromEnv({})).toThrow();
    expect(() => authConfigFromEnv({ AUTH_MODE: " " })).toThrow();
    expect(authConfigFromEnv({ CF_ACCESS_TEAM_DOMAIN: "cube27.cloudflareaccess.com", CF_ACCESS_AUD: "aud" })).toEqual({
      ...config,
      audience: "aud",
    });
  });

  it("refuses an unknown mode", () => {
    expect(() => authConfigFromEnv({ AUTH_MODE: "none" })).toThrow();
  });
});
