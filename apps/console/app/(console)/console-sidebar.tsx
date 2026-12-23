"use client";

import type { BusinessModel } from "@citeladder/core";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  Sidebar,
  SidebarClient,
  SidebarGroup,
  SidebarItem,
  SidebarNav,
  SidebarUser,
} from "@citeladder/ui";
import type { LucideIcon } from "lucide-react";
import {
  Bell,
  Binoculars,
  Building2,
  Clapperboard,
  FileText,
  Funnel,
  House,
  Image,
  Megaphone,
  Package,
  Plug,
  Receipt,
  ShieldCheck,
  Store,
  UserPlus,
  Sparkles,
  Target,
  Users,
  WandSparkles,
  Workflow,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { showsPage } from "@/lib/client-pages";
import { THEME_COOKIE } from "@/lib/auth/config";
import { THEMES, themeAttribute, themeSchema, type Theme } from "@/lib/theme";

export type SidebarClientEntry = {
  readonly id: string;
  readonly name: string;
  readonly open: number;
  readonly businessModel: BusinessModel;
};

export type ConsoleSidebarProps = {
  readonly clients: readonly SidebarClientEntry[];
  readonly user: { readonly name: string; readonly email: string; readonly role: "admin" | "marketer" };
  readonly mode: "dev" | "access";
  readonly theme: Theme;
};

type Section =
  | { readonly kind: "page"; readonly path: string; readonly label: string; readonly icon: LucideIcon }
  | { readonly kind: "external"; readonly href: string; readonly label: string; readonly icon: LucideIcon };

const groups: readonly { readonly label: string; readonly sections: readonly Section[] }[] = [
  {
    label: "Plan",
    sections: [
      { kind: "page", path: "goals", label: "Goals and plan", icon: Target },
      { kind: "page", path: "reports", label: "Reports", icon: FileText },
      { kind: "page", path: "skills", label: "Skills", icon: WandSparkles },
    ],
  },
  {
    label: "Insights",
    sections: [
      { kind: "page", path: "revenue", label: "Revenue truth", icon: Receipt },
      { kind: "page", path: "products", label: "Products", icon: Package },
      { kind: "page", path: "conversion", label: "Landing pages", icon: Funnel },
      { kind: "page", path: "marketplaces", label: "Marketplaces", icon: Store },
      { kind: "page", path: "leads", label: "Leads", icon: UserPlus },
      { kind: "page", path: "creatives", label: "Creatives", icon: Image },
      { kind: "page", path: "competitor-ads", label: "Competitor ads", icon: Binoculars },
      { kind: "external", href: "https://citeladder.com", label: "AI visibility", icon: Sparkles },
    ],
  },
  {
    label: "Run",
    sections: [
      { kind: "page", path: "campaigns", label: "Campaigns", icon: Megaphone },
      { kind: "page", path: "flows", label: "Flows", icon: Workflow },
      { kind: "page", path: "contacts", label: "Contacts and segments", icon: Users },
      { kind: "page", path: "creators", label: "Creators", icon: Clapperboard },
    ],
  },
  { label: "Settings", sections: [{ kind: "page", path: "settings", label: "Connections and agents", icon: Plug }] },
];

const DATED_PATHS: ReadonlySet<string> = new Set([
  "",
  "revenue",
  "products",
  "conversion",
  "marketplaces",
  "leads",
  "campaigns",
  "flows",
]);

const themeLabels: Record<Theme, string> = { system: "Match system", light: "Light", dark: "Dark" };
const ONE_YEAR_SECONDS = 31_536_000;

function clientCount(count: number): string {
  return count === 1 ? "1 client" : `${count.toLocaleString("en-IN")} clients`;
}

type SectionLink = { readonly client: string; readonly path: string; readonly period: string | null };

function sectionHref({ client, path, period }: SectionLink): string {
  const link = path === "" ? `/c/${client}` : `/c/${client}/${path}`;
  return period !== null && DATED_PATHS.has(path) ? `${link}?${new URLSearchParams({ period })}` : link;
}

function ClientSwitcher({ clients, current }: Readonly<{ clients: ConsoleSidebarProps["clients"]; current?: string }>) {
  const router = useRouter();
  const section = usePathname().split("/")[3] ?? "";
  const period = useSearchParams().get("period");
  const selected = clients.find((client) => client.id === current);
  return (
    <Menu>
      <MenuTrigger asChild>
        <SidebarClient name={selected?.name ?? "Choose a client"} meta={clientCount(clients.length)} />
      </MenuTrigger>
      <MenuContent align="start">
        <MenuLabel>Clients</MenuLabel>
        <MenuRadioGroup
          value={current ?? ""}
          onValueChange={(id) => {
            const next = clients.find((client) => client.id === id);
            const path = next !== undefined && showsPage(next.businessModel, section) ? section : "";
            router.push(sectionHref({ client: id, path, period }));
          }}
        >
          {clients.map((client) => (
            <MenuRadioItem key={client.id} value={client.id}>
              <span className="min-w-0 truncate">{client.name}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function UserMenu({ user, mode, theme }: Readonly<Omit<ConsoleSidebarProps, "clients">>) {
  const [chosen, setChosen] = useState(theme);
  const choose = (value: string) => {
    const next = themeSchema.parse(value);
    setChosen(next);
    const attribute = themeAttribute(next);
    if (attribute === undefined) delete document.documentElement.dataset["theme"];
    else document.documentElement.dataset["theme"] = attribute;
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
  };
  return (
    <Menu>
      <MenuTrigger asChild>
        <SidebarUser name={user.name} meta={user.email} />
      </MenuTrigger>
      <MenuContent side="top" align="start">
        <MenuLabel>Theme</MenuLabel>
        <MenuRadioGroup value={chosen} onValueChange={choose}>
          {THEMES.map((value) => (
            <MenuRadioItem key={value} value={value}>
              {themeLabels[value]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem asChild>
          {mode === "dev" ? <Link href="/login">Switch user</Link> : <a href="/cdn-cgi/access/logout">Sign out</a>}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function ConsoleSidebar({ clients, user, mode, theme }: Readonly<ConsoleSidebarProps>) {
  const params = useParams<{ client?: string }>();
  const pathname = usePathname();
  const current = clients.find((client) => client.id === params.client);
  const section = pathname.split("/")[3] ?? "";
  const period = useSearchParams().get("period");
  return (
    <Sidebar>
      <ClientSwitcher clients={clients} {...(current === undefined ? {} : { current: current.id })} />
      <SidebarNav label="Main navigation">
        {current === undefined ? null : (
          <>
            <SidebarGroup>
              <SidebarItem
                as={Link}
                href={sectionHref({ client: current.id, path: "", period })}
                icon={House}
                label="Home"
                current={section === ""}
              />
              <SidebarItem
                as={Link}
                href={sectionHref({ client: current.id, path: "actions", period })}
                icon={Zap}
                label="Actions"
                count={current.open}
                current={section === "actions"}
              />
              <SidebarItem
                as={Link}
                href={sectionHref({ client: current.id, path: "alerts", period })}
                icon={Bell}
                label="Alerts"
                current={section === "alerts"}
              />
            </SidebarGroup>
            {groups.map((group) => (
              <SidebarGroup key={group.label} label={group.label}>
                {group.sections
                  .filter((item) => item.kind === "external" || showsPage(current.businessModel, item.path))
                  .map((item) =>
                    item.kind === "page" ? (
                      <SidebarItem
                        key={item.path}
                        as={Link}
                        href={sectionHref({ client: current.id, path: item.path, period })}
                        icon={item.icon}
                        label={item.label}
                        current={section === item.path}
                      />
                    ) : (
                      <SidebarItem
                        key={item.href}
                        href={item.href}
                        target="_blank"
                        rel="noreferrer"
                        icon={item.icon}
                        label={item.label}
                        trailing="CiteLadder"
                      />
                    ),
                  )}
              </SidebarGroup>
            ))}
          </>
        )}
        <SidebarGroup>
          <SidebarItem
            as={Link}
            href={period === null ? "/clients" : `/clients?${new URLSearchParams({ period })}`}
            icon={Building2}
            label="All clients"
            current={pathname === "/clients"}
          />
          {user.role === "admin" ? (
            <SidebarItem
              as={Link}
              href="/admin"
              icon={ShieldCheck}
              label="Admin"
              current={pathname.startsWith("/admin")}
            />
          ) : null}
        </SidebarGroup>
      </SidebarNav>
      <div className="mt-auto">
        <UserMenu user={user} mode={mode} theme={theme} />
      </div>
    </Sidebar>
  );
}
