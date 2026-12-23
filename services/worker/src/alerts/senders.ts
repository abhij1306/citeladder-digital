import { engineHttp, EngineHttpError, parseBaseUrl, requestJson, type HttpSettings } from "@citeladder/adapters/kit";
import { clippedText, describeError, LIMITS, type AlertChannel, type TeamMessage } from "@citeladder/core";
import type { SendOutcome } from "@citeladder/db";
import { createTransport } from "nodemailer";
import { z } from "zod";

export type Outbound = {
  readonly id: string;
  readonly address: string;
  readonly message: TeamMessage;
  readonly url: string;
};
export type TeamSender = (outbound: Outbound) => Promise<SendOutcome>;
export type TeamSenders = Readonly<Record<AlertChannel, TeamSender | null>>;

export const NO_SENDERS: TeamSenders = { email: null, whatsapp: null };

const blank = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

const smtpSchema = z.object({
  SMTP_HOST: z.preprocess(blank, z.string().optional()),
  SMTP_PORT: z.preprocess(blank, z.coerce.number().int().min(1).max(65_535).default(587)),
  SMTP_USERNAME: z.preprocess(blank, z.string().optional()),
  SMTP_PASSWORD: z.preprocess(blank, z.string().optional()),
  SMTP_FROM: z.preprocess(blank, z.string().optional()),
});

const smtpErrorSchema = z.object({ responseCode: z.number().int().optional(), command: z.string().optional() });

export function emailOutcome(error: unknown): SendOutcome {
  const reason = describeError(error);
  const { responseCode, command } = smtpErrorSchema.safeParse(error).data ?? {};
  if (responseCode !== undefined) return { kind: responseCode >= 500 ? "refused" : "retry", reason };
  return { kind: command === "CONN" ? "retry" : "unknown", reason };
}

export function emailText(message: TeamMessage, url: string): string {
  return [...message.lines, "", `Open in the Console: ${url}`].join("\n");
}

export type Mail = {
  readonly from: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly messageId: string;
};

export function emailSender(deliver: (mail: Mail) => Promise<unknown>, from: string): TeamSender {
  const domain = /@([^\s>]+)/.exec(from)?.[1] ?? "localhost";
  return async ({ id, address, message, url }) => {
    try {
      await deliver({
        from,
        to: address,
        subject: message.title,
        text: emailText(message, url),
        messageId: `<${id}@${domain}>`,
      });
      return { kind: "sent" };
    } catch (error) {
      return emailOutcome(error);
    }
  };
}

function smtpSender(env: NodeJS.ProcessEnv): TeamSender | null {
  const smtp = smtpSchema.parse(env);
  const from = smtp.SMTP_FROM ?? smtp.SMTP_USERNAME;
  if (smtp.SMTP_HOST === undefined || from === undefined) return null;
  const implicitTls = smtp.SMTP_PORT === 465;
  const transport = createTransport({
    host: smtp.SMTP_HOST,
    port: smtp.SMTP_PORT,
    secure: implicitTls,
    requireTLS: !implicitTls,
    connectionTimeout: LIMITS.platformRequestTimeoutMs,
    greetingTimeout: LIMITS.platformRequestTimeoutMs,
    socketTimeout: LIMITS.platformRequestTimeoutMs,
    ...(smtp.SMTP_USERNAME === undefined ? {} : { auth: { user: smtp.SMTP_USERNAME, pass: smtp.SMTP_PASSWORD ?? "" } }),
  });
  return emailSender((mail) => transport.sendMail(mail), from);
}

const whatsappSchema = z.object({
  META_GRAPH_BASE_URL: z.preprocess(blank, z.string().optional()),
  ALERT_WHATSAPP_PHONE_ID: z.preprocess(
    blank,
    z
      .string()
      .regex(/^\d{1,30}$/)
      .optional(),
  ),
  ALERT_WHATSAPP_TEMPLATE: z.preprocess(
    blank,
    z
      .string()
      .regex(/^[a-z0-9_]{1,512}$/)
      .default("team_update"),
  ),
  ALERT_WHATSAPP_LANGUAGE: z.preprocess(
    blank,
    z
      .string()
      .regex(/^[a-z]{2}(_[A-Z]{2})?$/)
      .default("en"),
  ),
  WHATSAPP_ALERTS_TOKEN: z.preprocess(blank, z.string().optional()),
});

const acceptedSchema = z.object({ messages: z.array(z.object({ id: z.string() })).min(1) });
const graphErrorSchema = z.object({ error: z.object({ message: z.string(), code: z.number().int() }) });
const PASSING_GRAPH_CODES: ReadonlySet<number> = new Set([4, 80_007, 130_429, 131_016, 131_056]);

export function templateParameter(text: string): string {
  return clippedText(text.replaceAll(/\s+/gu, " ").trim(), LIMITS.whatsappParamChars);
}

function graphOutcome(error: unknown): SendOutcome {
  if (!(error instanceof EngineHttpError)) return { kind: "unknown", reason: describeError(error) };
  const answer = graphError(error.body);
  const reason = answer === null ? `WhatsApp answered ${error.status}` : `WhatsApp: ${answer.message}`;
  const passing = error.status === 429 || (answer !== null && PASSING_GRAPH_CODES.has(answer.code));
  if (passing) return { kind: "retry", reason };
  return error.status >= 500 ? { kind: "unknown", reason } : { kind: "refused", reason };
}

function graphError(body: string): { readonly message: string; readonly code: number } | null {
  try {
    return graphErrorSchema.safeParse(JSON.parse(body)).data?.error ?? null;
  } catch {
    return null;
  }
}

function whatsappSender(env: NodeJS.ProcessEnv, settings: HttpSettings): TeamSender | null {
  const config = whatsappSchema.parse(env);
  const { META_GRAPH_BASE_URL: graph, ALERT_WHATSAPP_PHONE_ID: phone, WHATSAPP_ALERTS_TOKEN: token } = config;
  if (graph === undefined || phone === undefined || token === undefined) return null;
  const http = engineHttp(
    {
      engine: "whatsapp",
      baseUrl: parseBaseUrl("META_GRAPH_BASE_URL", graph),
      headers: { authorization: `Bearer ${token}` },
    },
    settings,
  );
  return async ({ address, message, url }) => {
    const parameters = [message.title, message.lines.join(" "), url].map((text) => ({
      type: "text",
      text: templateParameter(text),
    }));
    try {
      await requestJson(http, {
        method: "POST",
        path: `/${phone}/messages`,
        once: true,
        body: {
          messaging_product: "whatsapp",
          to: address,
          type: "template",
          template: {
            name: config.ALERT_WHATSAPP_TEMPLATE,
            language: { code: config.ALERT_WHATSAPP_LANGUAGE },
            components: [{ type: "body", parameters }],
          },
        },
        schema: acceptedSchema,
      });
      return { kind: "sent" };
    } catch (error) {
      return graphOutcome(error);
    }
  };
}

export function teamSendersFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): TeamSenders {
  return { email: smtpSender(env), whatsapp: whatsappSender(env, settings) };
}
