import { createLogger } from "@citeladder/core";
import { airbyteSettings, createAirbyteClient } from "../airbyte.ts";
import { connectClient, parseConnectArgs } from "../airbyte-connect.ts";
import { parseIngestEnv } from "../env.ts";

const log = createLogger("airbyte-connect");
const env = parseIngestEnv({ ...process.env, INGEST_MODE: "airbyte", AIRBYTE_CONNECTIONS: "{}" });
if (env.INGEST_MODE !== "airbyte") throw new Error("unreachable: INGEST_MODE is forced to airbyte");
const api = createAirbyteClient(
  airbyteSettings({
    apiBase: env.AIRBYTE_API_BASE,
    clientId: env.AIRBYTE_CLIENT_ID,
    clientSecret: env.AIRBYTE_CLIENT_SECRET,
  }),
);
const { provisioned, connections } = await connectClient(api, {
  args: parseConnectArgs(process.argv.slice(2)),
  env: process.env,
});
log.info("airbyte connection ready", {
  client: provisioned.client,
  target: provisioned.target,
  connectionId: provisioned.connection.id,
  created: provisioned.connection.created,
});
const line = JSON.stringify(connections);
if (/['\\\n]/.test(line))
  throw new Error("AIRBYTE_CONNECTIONS would contain a quote or backslash; check the client slugs");
process.stdout.write(`AIRBYTE_CONNECTIONS='${line}'\n`);
