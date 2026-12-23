import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { LIMITS } from "@citeladder/core";
import { z } from "zod";

export const SEALED_PREFIX = "v1.";

const CIPHER = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const PKCS8_X25519 = Buffer.from("302e020100300506032b656e04220420", "hex");

export const encryptionKeySchema = z.string().trim().min(16);
export const publicSealingKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/);
const secretValueSchema = z
  .string()
  .min(1)
  .refine((value) => Buffer.byteLength(value) <= LIMITS.secretValueBytes, "secret is too long");

export type SecretSealer = { readonly seal: (name: string, value: string) => string };
export type SecretBox = SecretSealer & { readonly open: (name: string, sealed: string) => string };

export class SecretUnreadableError extends Error {
  readonly secretName: string;

  constructor(name: string) {
    super(`secret ${name} cannot be decrypted with this key`);
    this.name = "SecretUnreadableError";
    this.secretName = name;
  }
}

const base64url = (part: Buffer) => part.toString("base64url");
const derive = (input: { readonly from: string | Buffer; readonly salt: string | Buffer; readonly info: string }) =>
  Buffer.from(hkdfSync("sha256", input.from, input.salt, input.info, KEY_BYTES));

type Entry = { readonly name: string; readonly value: string };
type Parts = readonly [iv: string, tag: string, body: string];

function encrypt(key: Buffer, { name, value }: Entry): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(name));
  const body = Buffer.concat([cipher.update(secretValueSchema.parse(value), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map(base64url).join(".");
}

function decrypt(key: Buffer, entry: { readonly name: string; readonly parts: Parts }): string {
  const { name, parts } = entry;
  const [iv, tag, body] = parts;
  const decipher = createDecipheriv(CIPHER, key, Buffer.from(iv, "base64url"), { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}

function publicKeyOf(encoded: string): KeyObject {
  const x = publicSealingKeySchema.parse(encoded);
  return createPublicKey({ key: { kty: "OKP", crv: "X25519", x }, format: "jwk" });
}

function encoded(key: KeyObject): string {
  return publicSealingKeySchema.parse(key.export({ format: "jwk" }).x);
}

function openingKey(encryptionKey: string): KeyObject {
  const from = encryptionKeySchema.parse(encryptionKey);
  const seed = derive({ from, salt: "citeladder", info: "secrets:x25519:v1" });
  return createPrivateKey({ key: Buffer.concat([PKCS8_X25519, seed]), format: "der", type: "pkcs8" });
}

function agreedKey(input: {
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;
  readonly sender: string;
  readonly receiver: string;
}): Buffer {
  const { privateKey, publicKey, sender, receiver } = input;
  const from = diffieHellman({ privateKey, publicKey });
  return derive({ from, salt: `${sender}.${receiver}`, info: "secrets:sealed:v1" });
}

export function publicSealingKey(encryptionKey: string): string {
  return encoded(createPublicKey(openingKey(encryptionKey)));
}

export function secretSealer(publicSealingKeyText: string): SecretSealer {
  const publicKey = publicKeyOf(publicSealingKeyText);
  const receiver = encoded(publicKey);
  return {
    seal: (name, value) => {
      const once = generateKeyPairSync("x25519");
      const sender = encoded(once.publicKey);
      const key = agreedKey({ privateKey: once.privateKey, publicKey, sender, receiver });
      return `${SEALED_PREFIX}${sender}.${encrypt(key, { name, value })}`;
    },
  };
}

export function secretBox(encryptionKey: string): SecretBox {
  const from = encryptionKeySchema.parse(encryptionKey);
  const key = derive({ from, salt: "citeladder", info: "secrets:v1" });
  const privateKey = openingKey(from);
  const receiver = encoded(createPublicKey(privateKey));
  const openPublic = (entry: { readonly name: string; readonly sender: string; readonly parts: Parts }) => {
    const { sender } = entry;
    return decrypt(agreedKey({ privateKey, publicKey: publicKeyOf(sender), sender, receiver }), entry);
  };
  return {
    seal: (name, value) => SEALED_PREFIX + encrypt(key, { name, value }),
    open: (name, sealed) => {
      const [first, second, third, fourth, ...rest] = sealed.slice(SEALED_PREFIX.length).split(".");
      if (!sealed.startsWith(SEALED_PREFIX) || rest.length > 0) throw new SecretUnreadableError(name);
      if (first === undefined || second === undefined || third === undefined) throw new SecretUnreadableError(name);
      try {
        return fourth === undefined
          ? decrypt(key, { name, parts: [first, second, third] })
          : openPublic({ name, sender: first, parts: [second, third, fourth] });
      } catch {
        throw new SecretUnreadableError(name);
      }
    },
  };
}
