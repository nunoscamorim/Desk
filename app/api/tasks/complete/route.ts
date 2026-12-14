import { requireAdmin } from "@/lib/auth";
import { buildTasksService } from "@/lib/dashboard/get-dashboard";
import { getServiceConfiguration } from "@/lib/services/config";

/**
 * Marks a task done at its source.
 *
 * Behind the admin session, like the TV routes: this writes to the owner's
 * Google account, and an open route let anyone who found the address tick off
 * their tasks. The kiosk iPad signs in once and keeps the session.
 */
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const body = await request.json().catch(() => ({})) as { id?: string; listId?: string | null };
  if (!body.id) return Response.json({ error: "id is required" }, { status: 400 });

  const service = await buildTasksService(getServiceConfiguration());
  try {
    await service.completeTask(body.id, body.listId ?? null);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not complete the task" }, { status: 502 });
  }
}
