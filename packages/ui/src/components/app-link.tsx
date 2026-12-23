"use client";

import { createContext, useContext, type ComponentPropsWithoutRef, type ComponentType, type ReactNode } from "react";

type RoutedLinkProps = { href: string; className?: string | undefined; children?: ReactNode };
export type RoutedLink = ComponentType<RoutedLinkProps>;
export type AppLinkProps = Omit<RoutedLinkProps, "href"> &
  Pick<ComponentPropsWithoutRef<"a">, "href" | "download" | "target">;

const LinkContext = createContext<RoutedLink | "a">("a");

export function LinkProvider({ link, children }: Readonly<{ link: RoutedLink; children: ReactNode }>) {
  return <LinkContext.Provider value={link}>{children}</LinkContext.Provider>;
}

const IN_APP_PATH = /^\/(?!\/)/;

export function AppLink({ href, download, target, ...props }: Readonly<AppLinkProps>) {
  const Routed = useContext(LinkContext);
  const inApp = href !== undefined && IN_APP_PATH.test(href) && download === undefined && target === undefined;
  return inApp ? <Routed href={href} {...props} /> : <a href={href} download={download} target={target} {...props} />;
}
