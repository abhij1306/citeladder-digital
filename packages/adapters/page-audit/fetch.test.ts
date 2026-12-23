import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { LIMITS } from "@citeladder/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPage, isPublicAddress, type FetchDeps } from "./fetch.ts";

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  vi.restoreAllMocks();
});

async function site(listener: RequestListener, deps: Partial<FetchDeps> = {}): Promise<FetchDeps> {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    allowedHost: (host) => host === "shop.example",
    resolve: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]),
    isAllowedAddress: () => true,
    port: (server.address() as AddressInfo).port,
    ...deps,
  };
}

const html: RequestListener = (_, response) =>
  void response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<h1>नमस्ते</h1>");
const refused = (kind: string) => ({ name: "PageRefusedError", kind });

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.5",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "2001:db8::1",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["8.8.8.8", "23.227.38.65", "2606:4700::6810:85e5"])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe("fetchPage", () => {
  it("reads a compressed page and measures it", async () => {
    const deps = await site(
      (_, response) =>
        void response
          .writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" })
          .end(gzipSync("<h1>Quilts</h1>")),
    );
    const page = await fetchPage("http://shop.example/quilt", deps);
    expect(page).toMatchObject({ finalUrl: "http://shop.example/quilt", html: "<h1>Quilts</h1>", htmlBytes: 15 });
    expect(page.responseMs).toBeGreaterThanOrEqual(0);
  });

  it("never connects when any resolved address is internal", async () => {
    const listener = vi.fn(html);
    const resolve = () =>
      Promise.resolve([
        { address: "8.8.8.8", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]);
    const deps = await site(listener, { resolve, isAllowedAddress: isPublicAddress });
    await expect(fetchPage("http://shop.example/", deps)).rejects.toMatchObject(refused("address"));
    expect(listener).not.toHaveBeenCalled();
  });

  it.each(["http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "http://localhost/", "http://db.internal/"])(
    "refuses %s before looking it up",
    async (address) => {
      const resolve = vi.fn(() => Promise.resolve([{ address: "127.0.0.1", family: 4 }]));
      await expect(fetchPage(address, { allowedHost: () => true, resolve })).rejects.toMatchObject(refused("address"));
      expect(resolve).not.toHaveBeenCalled();
    },
  );

  it("follows a redirect within the client's site and checks every step", async () => {
    const deps = await site((request, response) => {
      if (request.url === "/old") response.writeHead(301, { location: "/new" }).end();
      else html(request, response);
    });
    await expect(fetchPage("http://shop.example/old", deps)).resolves.toMatchObject({
      finalUrl: "http://shop.example/new",
      html: "<h1>नमस्ते</h1>",
    });
  });

  it.each([
    ["http://169.254.169.254/latest/meta-data", "address"],
    ["file:///etc/passwd", "address"],
    ["https://other.example/", "site"],
  ])("does not follow a redirect to %s", async (location, kind) => {
    const deps = await site((_, response) => void response.writeHead(302, { location }).end());
    await expect(fetchPage("http://shop.example/", deps)).rejects.toMatchObject(refused(kind));
  });

  it("stops a redirect loop", async () => {
    const listener = vi.fn<RequestListener>((_, response) => void response.writeHead(302, { location: "/" }).end());
    await expect(fetchPage("http://shop.example/", await site(listener))).rejects.toMatchObject(refused("redirects"));
    expect(listener).toHaveBeenCalledTimes(LIMITS.pageAuditRedirects + 1);
  });

  it("stops at the size limit after unpacking", async () => {
    const bomb = gzipSync(Buffer.alloc(LIMITS.pageAuditBytes + 1, "a"));
    const deps = await site(
      (_, response) =>
        void response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(bomb),
    );
    await expect(fetchPage("http://shop.example/", deps)).rejects.toMatchObject(refused("size"));
  });

  it("stops a page that never finishes", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(slowSignal());
    const deps = await site(
      (_, response) => void response.writeHead(200, { "content-type": "text/html" }).write("<p>"),
    );
    await expect(fetchPage("http://shop.example/", deps)).rejects.toMatchObject(refused("time"));
  });

  it("refuses files, error pages and unknown hosts with a plain reason", async () => {
    const deps = await site((request, response) => {
      if (request.url === "/file") response.writeHead(200, { "content-type": "application/pdf" }).end("x");
      else response.writeHead(404, { "content-type": "text/html" }).end("x");
    });
    await expect(fetchPage("http://shop.example/file", deps)).rejects.toMatchObject(refused("type"));
    await expect(fetchPage("http://shop.example/gone", deps)).rejects.toThrow("The page answered with error 404.");
    const unknown = { ...deps, resolve: () => Promise.reject(new Error("ENOTFOUND")) };
    await expect(fetchPage("http://shop.example/", unknown)).rejects.toMatchObject(refused("unreachable"));
    await expect(fetchPage("http://rival.example/", deps)).rejects.toMatchObject(refused("site"));
  });
});

function slowSignal(): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  return controller.signal;
}
