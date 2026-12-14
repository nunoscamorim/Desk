import { clearedSessionCookieHeader } from "@/lib/auth";
export async function POST() { const response = Response.json({ authenticated: false }); response.headers.append("Set-Cookie", clearedSessionCookieHeader()); return response; }
