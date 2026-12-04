import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { THEME_COOKIE } from "@/lib/auth/config";
import { themeAttribute, themeSchema } from "@/lib/theme";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "CiteLadder Digital", template: "%s · CiteLadder Digital" },
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const theme = themeSchema.parse((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en-IN" className={fontVariables} data-theme={themeAttribute(theme)}>
      <body>{children}</body>
    </html>
  );
}
