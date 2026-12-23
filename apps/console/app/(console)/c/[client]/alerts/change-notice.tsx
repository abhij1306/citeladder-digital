import { cn, Text } from "@citeladder/ui";
import type { ChangeNotice } from "./use-alert-change";

export function ChangeNoticeLine({ notice }: Readonly<{ notice: ChangeNotice | undefined }>) {
  return (
    <>
      <Text as="p" role="status" className={cn("m-0 px-4", notice?.tone === "done" ? "pt-2" : "sr-only")}>
        {notice?.tone === "done" ? notice.text : null}
      </Text>
      <Text
        as="p"
        role="alert"
        className={cn("m-0 px-4 text-negative", notice?.tone === "problem" ? "pt-2" : "sr-only")}
      >
        {notice?.tone === "problem" ? notice.text : null}
      </Text>
    </>
  );
}
