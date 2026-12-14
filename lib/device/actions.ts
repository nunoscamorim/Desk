/**
 * Raised when an action endpoint answers 401: the server has an admin password
 * and this screen holds no session. That is a different fix from a failed call,
 * which retrying may cure, and the display says so rather than showing the same
 * "couldn't" message for both.
 */
export class SignInRequiredError extends Error {
  constructor() { super("This screen isn’t signed in."); this.name = "SignInRequiredError"; }
}

/** POSTs JSON to one of the display's action endpoints, raising SignInRequiredError on a 401. */
export async function postAction(url: string, body: unknown): Promise<Response> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (response.status === 401) throw new SignInRequiredError();
  return response;
}
