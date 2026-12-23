import { publicSealingKey } from "../sealing.ts";

process.stdout.write(`${publicSealingKey(process.env["APP_ENCRYPTION_KEY"] ?? "")}\n`);
