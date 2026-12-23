import { lookup } from "node:dns";
import type { LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIPv6, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { auditableUrl, LIMITS } from "@citeladder/core";

export const REFUSALS = {
  address: "This address does not lead to a public web page.",
  site: "The page forwards to a site that is not on this client's list.",
  redirects: "The page forwards too many times.",
  type: "This address is not a web page.",
  size: "The page is too large to read.",
  time: "The page took too long to answer.",
  unreachable: "The page could not be reached.",
} as const;
export type RefusalKind = keyof typeof REFUSALS | "status";

export class PageRefusedError extends Error {
  readonly kind: RefusalKind;

  constructor(kind: RefusalKind, message?: string) {
    super(message ?? (kind === "status" ? "The page answered with an error." : REFUSALS[kind]));
    this.name = "PageRefusedError";
    this.kind = kind;
  }
}

const RESERVED = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  RESERVED.addSubnet(network, prefix, "ipv4");
}
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
const RESERVED_V6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  RESERVED_V6.addSubnet(network, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  if (isIPv6(address)) return GLOBAL_V6.check(address, "ipv6") && !RESERVED_V6.check(address, "ipv6");
  return !RESERVED.check(address, "ipv4");
}

export type Resolve = (host: string) => Promise<readonly LookupAddress[]>;

const systemResolve: Resolve = (host) =>
  new Promise((resolve, reject) => {
    lookup(host, { all: true }, (error, addresses) => (error === null ? resolve(addresses) : reject(error)));
  });

export type FetchDeps = {
  readonly allowedHost: (host: string) => boolean;
  readonly resolve?: Resolve;
  readonly isAllowedAddress?: (address: string) => boolean;
  readonly port?: number;
};

export type FetchedPage = {
  readonly finalUrl: string;
  readonly html: string;
  readonly htmlBytes: number;
  readonly responseMs: number;
};

function guardedLookup(deps: FetchDeps): LookupFunction {
  const resolve = deps.resolve ?? systemResolve;
  const allowed = deps.isAllowedAddress ?? isPublicAddress;
  return (host, options, callback) => {
    resolve(host).then(
      (addresses) => {
        const first = addresses[0];
        if (first === undefined || !addresses.every((entry) => allowed(entry.address))) {
          callback(new PageRefusedError("address"), "", 0);
          return;
        }
        if (options.all === true) callback(null, [...addresses]);
        else callback(null, first.address, first.family);
      },
      () => callback(new PageRefusedError("unreachable"), "", 0),
    );
  };
}

type Opened = { readonly response: IncomingMessage; readonly responseMs: number };

function open(url: URL, deps: FetchDeps, signal: AbortSignal): Promise<Opened> {
  const started = performance.now();
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    request(
      url,
      {
        signal,
        agent: false,
        lookup: guardedLookup(deps),
        ...(deps.port === undefined ? {} : { port: deps.port }),
        headers: {
          accept: "text/html,application/xhtml+xml",
          "accept-encoding": "gzip, br, deflate",
          "accept-language": "en-IN,en;q=0.8",
          "user-agent":
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 PageAudit/1.0",
        },
      },
      (response) => resolve({ response, responseMs: Math.round(performance.now() - started) }),
    )
      .on("error", reject)
      .end();
  });
}

function decoded(response: IncomingMessage): Readable {
  switch (response.headers["content-encoding"]?.trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return response.pipe(createGunzip());
    case "br":
      return response.pipe(createBrotliDecompress());
    case "deflate":
      return response.pipe(createInflate());
    default:
      return response;
  }
}

function readBody(response: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const body = decoded(response);
    const chunks: Buffer[] = [];
    let size = 0;
    const fail = (error: Error) => {
      response.destroy();
      body.destroy();
      reject(error);
    };
    response.on("error", fail);
    body.on("error", fail);
    body.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > LIMITS.pageAuditBytes) fail(new PageRefusedError("size"));
      else chunks.push(chunk);
    });
    body.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function textOf(body: Buffer, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

function nextUrl(from: URL, location: string, deps: FetchDeps): URL {
  const target = URL.canParse(location, from.href) ? auditableUrl(new URL(location, from).href) : null;
  if (target === null) throw new PageRefusedError("address");
  if (!deps.allowedHost(target.hostname)) throw new PageRefusedError("site");
  return target;
}

async function visit(url: URL, deps: FetchDeps, trip: { readonly signal: AbortSignal; readonly hops: number }) {
  const { response, responseMs } = await open(url, deps, trip.signal);
  const status = response.statusCode ?? 0;
  const { location } = response.headers;
  if (status >= 300 && status < 400 && location !== undefined) {
    response.destroy();
    if (trip.hops >= LIMITS.pageAuditRedirects) throw new PageRefusedError("redirects");
    return visit(nextUrl(url, location, deps), deps, { ...trip, hops: trip.hops + 1 });
  }
  const contentType = response.headers["content-type"] ?? "";
  if (status !== 200) {
    response.destroy();
    throw new PageRefusedError("status", `The page answered with error ${status}.`);
  }
  if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(contentType)) {
    response.destroy();
    throw new PageRefusedError("type");
  }
  const body = await readBody(response);
  return { finalUrl: url.href, html: textOf(body, contentType), htmlBytes: body.byteLength, responseMs };
}

export async function fetchPage(address: string, deps: FetchDeps): Promise<FetchedPage> {
  const url = auditableUrl(address);
  if (url === null) throw new PageRefusedError("address");
  if (!deps.allowedHost(url.hostname)) throw new PageRefusedError("site");
  const signal = AbortSignal.timeout(LIMITS.pageAuditMs);
  try {
    return await visit(url, deps, { signal, hops: 0 });
  } catch (error) {
    if (signal.aborted) throw new PageRefusedError("time");
    throw error instanceof PageRefusedError ? error : new PageRefusedError("unreachable");
  }
}
