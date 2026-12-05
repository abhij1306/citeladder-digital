import { Button } from "@citeladder/ui";
import Link from "next/link";

export function RunSkillLink({ clientId }: Readonly<{ clientId: string }>) {
  return (
    <Button asChild>
      <Link href={`/c/${clientId}/skills`}>Run a skill</Link>
    </Button>
  );
}
