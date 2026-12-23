import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LAST_CLIENT_COOKIE } from "@/lib/auth/config";
import { requireUser } from "@/lib/auth/viewer";
import { activeClients } from "@/lib/clients";

export default async function StartPage() {
  const [, clients, jar] = await Promise.all([requireUser(), activeClients(), cookies()]);
  const last = jar.get(LAST_CLIENT_COOKIE)?.value;
  const target = clients.find((client) => client.id === last) ?? clients[0];
  redirect(target === undefined ? "/clients" : `/c/${target.id}`);
}
