"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function ContactsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Contacts and segments" what="Contacts and segments did not load." />;
}
