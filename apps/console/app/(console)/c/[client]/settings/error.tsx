"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function SettingsError(props: Readonly<PageErrorProps>) {
  return (
    <PageError {...props} title="Connections and agents" what="Connections and agents did not load." width="reading" />
  );
}
