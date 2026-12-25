import { NextRequest, NextResponse } from "next/server";
import { COOKIE_NAME, newSession, same, SESSION_SECONDS } from "@/lib/auth";

const SECRET = process.env.DASHBOARD_SECRET;

const cookie = (req: NextRequest, maxAge: number) => ({
  httpOnly: true,
  secure: req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
  sameSite: "lax" as const,
  maxAge,
  path: "/",
});

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const password = typeof body?.password === "string" ? body.password : "";

  if (!SECRET || !same(password, SECRET)) {
    // Slows guessing down. A long random secret is what stops it.
    await new Promise((r) => setTimeout(r, 1000));
    return NextResponse.json({ error: "invalid password" }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE_NAME, newSession(SECRET), cookie(req, SESSION_SECONDS));
  return res;
}

// Signs this browser out.
export async function DELETE(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE_NAME, "", cookie(req, 0));
  return res;
}

// Whether this dashboard has a password at all.
export async function GET() {
  return NextResponse.json({ password: !!SECRET });
}
