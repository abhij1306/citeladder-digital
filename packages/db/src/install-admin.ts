import { userEmailSchema } from "@citeladder/core";

export function installAdminEmail(env: NodeJS.ProcessEnv): string | null {
  const raw = env["CONSOLE_ADMIN_EMAIL"]?.trim() ?? "";
  if (raw === "") return null;
  return userEmailSchema.parse(raw);
}
