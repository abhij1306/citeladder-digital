import { AppShell } from "@citeladder/ui";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { THEME_COOKIE } from "@/lib/auth/config";
import { requireUser } from "@/lib/auth/viewer";
import { activeClients } from "@/lib/clients";
import { themeSchema } from "@/lib/theme";
import { ConsoleLinks } from "./console-links";
import { ConsoleSidebar } from "./console-sidebar";

export default async function ConsoleLayout({ children }: Readonly<{ children: ReactNode }>) {
  const viewer = await requireUser();
  const [clients, jar] = await Promise.all([activeClients(), cookies()]);
  return (
    <AppShell
      sidebar={
        <ConsoleSidebar
          clients={clients}
          user={{ name: viewer.user.name, email: viewer.user.email, role: viewer.user.role }}
          mode={viewer.mode}
          theme={themeSchema.parse(jar.get(THEME_COOKIE)?.value)}
        />
      }
    >
      <ConsoleLinks>{children}</ConsoleLinks>
    </AppShell>
  );
}
