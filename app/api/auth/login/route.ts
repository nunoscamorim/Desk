import { clearLoginFailures, clientAddress, isPasswordConfigured, isValidPassword, loginRetryAfterSeconds, recordLoginFailure, sessionCookieHeader } from "@/lib/auth";

export async function POST(request: Request) {
  if (!isPasswordConfigured()) return Response.json({ error: "ADMIN_PASSWORD is not configured" }, { status: 503 });
  const address = clientAddress(request);
  const retryAfter = loginRetryAfterSeconds(address);
  if (retryAfter > 0) return Response.json({ error: "Too many attempts", retryAfterSeconds: retryAfter }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
  const body = await request.json().catch(() => ({})) as { password?: unknown };
  if (typeof body.password !== "string" || !body.password || !isValidPassword(body.password)) {
    recordLoginFailure(address);
    return Response.json({ error: "Invalid password" }, { status: 401 });
  }
  clearLoginFailures(address);
  const response = Response.json({ authenticated: true });
  response.headers.append("Set-Cookie", sessionCookieHeader());
  return response;
}
