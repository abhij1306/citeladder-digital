import { createHash, createHmac } from "node:crypto";

export type S3Credentials = { readonly accessKeyId: string; readonly secretAccessKey: string };

export type SignInput = {
  readonly method: "GET" | "HEAD" | "PUT";
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly region: string;
  readonly credentials: S3Credentials;
};

const ALGORITHM = "AWS4-HMAC-SHA256";

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

export function amzDate(at: Date): string {
  return at
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

export function signS3(input: SignInput): string {
  const headers = new Map<string, string>([["host", input.url.host]]);
  for (const [name, value] of Object.entries(input.headers)) headers.set(name.toLowerCase(), value.trim());
  const date = headers.get("x-amz-date");
  const payloadHash = headers.get("x-amz-content-sha256");
  if (date === undefined || payloadHash === undefined)
    throw new Error("x-amz-date and x-amz-content-sha256 are required");
  const names = [...headers.keys()].toSorted((left, right) => Number(left > right) - Number(left < right));
  const canonical = [
    input.method,
    input.url.pathname,
    "",
    ...names.map((name) => `${name}:${headers.get(name) ?? ""}`),
    "",
    names.join(";"),
    payloadHash,
  ].join("\n");
  const scope = `${date.slice(0, 8)}/${input.region}/s3/aws4_request`;
  const toSign = [ALGORITHM, date, scope, sha256Hex(canonical)].join("\n");
  const key = ["s3", "aws4_request"].reduce(
    (previous, part) => hmac(previous, part),
    hmac(hmac(`AWS4${input.credentials.secretAccessKey}`, date.slice(0, 8)), input.region),
  );
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return `${ALGORITHM} Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
}
