import { clientSlugSchema } from "@citeladder/core";
import { NextResponse, type NextRequest } from "next/server";
import { LAST_CLIENT_COOKIE } from "./lib/auth/config";

const ONE_YEAR_SECONDS = 31_536_000;

export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const slug = clientSlugSchema.safeParse(request.nextUrl.pathname.split("/")[2]);
  if (slug.success && request.cookies.get(LAST_CLIENT_COOKIE)?.value !== slug.data) {
    response.cookies.set(LAST_CLIENT_COOKIE, slug.data, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: ONE_YEAR_SECONDS,
    });
  }
  return response;
}

export const config = { matcher: "/c/:client/:path*" };
