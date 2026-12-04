import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire("/app/package.json");
const { io } = require("socket.io-client");

const plan = JSON.parse(process.env.KUMA_PLAN ?? "{}");
const username = process.env.KUMA_USER ?? "";
const password = process.env.KUMA_PASSWORD ?? "";
const NOTIFICATION = "CiteLadder Slack";
const TIMEOUT_MS = 10_000;

const socket = io(process.env.KUMA_URL ?? "http://127.0.0.1:3001", {
  transports: ["websocket"],
  reconnection: false,
});

async function within(promise, label) {
  const timer = new globalThis.AbortController();
  const expiry = delay(TIMEOUT_MS, undefined, { signal: timer.signal }).then(() => {
    throw new Error(`${label} timed out`);
  });
  expiry.catch(() => undefined);
  try {
    return await Promise.race([promise, expiry]);
  } finally {
    timer.abort();
  }
}

function call(event, ...args) {
  return within(new Promise((resolve) => socket.emit(event, ...args, resolve)), event);
}

function next(event) {
  return within(new Promise((resolve) => socket.once(event, resolve)), event);
}

function ok(result, label) {
  if (result === true || result?.ok === true) return result;
  throw new Error(`${label}: ${result?.msg ?? JSON.stringify(result)}`);
}

function monitorBody(monitor, notificationId) {
  return {
    type: "http",
    name: monitor.name,
    description: monitor.description,
    url: monitor.url,
    method: "GET",
    headers: monitor.host ? JSON.stringify({ Host: monitor.host }) : null,
    body: null,
    interval: 60,
    retryInterval: 60,
    resendInterval: 0,
    maxretries: 2,
    timeout: 48,
    maxredirects: 0,
    accepted_statuscodes: ["200-399"],
    ignoreTls: false,
    upsideDown: false,
    expiryNotification: false,
    active: true,
    parent: null,
    conditions: [],
    kafkaProducerBrokers: [],
    kafkaProducerSaslOptions: { mechanism: "None" },
    rabbitmqNodes: [],
    notificationIDList: notificationId === null ? {} : { [notificationId]: true },
  };
}

async function ensureNotification(notifications) {
  if (!plan.slackWebhookUrl) return null;
  const existing = notifications.find((item) => item.name === NOTIFICATION);
  const body = {
    name: NOTIFICATION,
    type: "slack",
    slackwebhookURL: plan.slackWebhookUrl,
    isDefault: true,
    applyExisting: true,
    active: true,
  };
  const result = ok(await call("addNotification", body, existing?.id ?? null), "addNotification");
  return result.id ?? existing?.id ?? null;
}

async function main() {
  await within(new Promise((resolve) => socket.once("connect", resolve)), "connect");
  if (await call("needSetup")) ok(await call("setup", username, password), "setup");
  const monitors = next("monitorList");
  const notifications = next("notificationList");
  ok(await call("login", { username, password, token: "" }), "login");
  const known = new Set(Object.values(await monitors).map((monitor) => monitor.name));
  const notificationId = await ensureNotification(await notifications);
  const missing = (plan.monitors ?? []).filter((monitor) => !known.has(monitor.name));
  await Promise.all(
    missing.map(async (monitor) => ok(await call("add", monitorBody(monitor, notificationId)), `add ${monitor.name}`)),
  );
  const added = missing.map((monitor) => monitor.name);
  process.stdout.write(
    `${JSON.stringify({ added, kept: [...known], slack: notificationId === null ? "not set" : "on" })}\n`,
  );
}

try {
  await main();
} finally {
  socket.close();
}
