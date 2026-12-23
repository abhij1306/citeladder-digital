"use client";

import { LinkProvider } from "@citeladder/ui";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

function OnDemandLink(props: Readonly<ComponentProps<typeof Link>>) {
  return <Link prefetch={false} {...props} />;
}

export function ConsoleLinks({ children }: Readonly<{ children: ReactNode }>) {
  return <LinkProvider link={OnDemandLink}>{children}</LinkProvider>;
}
