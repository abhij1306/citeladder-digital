"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function SkillsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Skills" what="Skills did not load." />;
}
