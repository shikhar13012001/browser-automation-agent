import { NextRequest, NextResponse } from "next/server";
import { COOKIE_NAME, same, validSession } from "@/lib/auth";

const SECRET = process.env.DASHBOARD_SECRET;

export function proxy(req: NextRequest) {
  if (!SECRET) {
    // Fine on your own machine. On a public host it would hand the dashboard, and through it a browser with
    // your logins, to anyone who finds the address.
    if (!process.env.VERCEL) return NextResponse.next();
    return new NextResponse("DASHBOARD_SECRET is not set, so this dashboard stays closed.", { status: 503 });
  }

  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();

  const bearer = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (validSession(req.cookies.get(COOKIE_NAME)?.value, SECRET) || (bearer && same(bearer, SECRET))) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("next", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
