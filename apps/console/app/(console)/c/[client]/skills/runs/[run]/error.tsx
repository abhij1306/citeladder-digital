"use client";

import { PageError, type PageErrorProps } from "../../../../../../page-error";

export default function SkillReportError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Skill report" what="This skill report did not load." />;
}
