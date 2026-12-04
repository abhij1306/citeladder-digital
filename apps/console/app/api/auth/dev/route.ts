import { userEmailSchema } from "@citeladder/core";
import { activeUserByEmail } from "@citeladder/db";
import { NextResponse } from "next/server";
import { DEV_USER_COOKIE, authConfigFromEnv } from "@/lib/auth/config";
import { database } from "@/lib/db";

export async function POST(request: Request) {
  if (authConfigFromEnv().mode !== "dev") return new NextResponse(null, { status: 404 });
  const form = await request.formData().catch(() => undefined);
  const email = userEmailSchema.safeParse(form?.get("email"));
  const user = email.success ? await activeUserByEmail(database(), email.data) : undefined;
  if (user === undefined) return NextResponse.redirect(new URL("/login?error=unknown", request.url), 303);
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.set(DEV_USER_COOKIE, user.email, { httpOnly: true, sameSite: "lax", path: "/" });
  return response;
}
