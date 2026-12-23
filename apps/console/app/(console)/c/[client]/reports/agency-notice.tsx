import { Text } from "@citeladder/ui";
import Link from "next/link";
import { requireUser } from "@/lib/auth/viewer";

export async function AgencyNotice() {
  const { user } = await requireUser();
  return (
    <Text as="p" role="status" tone="secondary" className="m-0">
      Reports show no agency name or logo yet.{" "}
      {user.role === "admin" ? (
        <Link href="/admin?tab=agency" className="underline underline-offset-2">
          Add them in Admin
        </Link>
      ) : (
        "An admin can add them in Admin"
      )}
      .
    </Text>
  );
}
