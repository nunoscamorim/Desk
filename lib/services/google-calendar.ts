import { fetchWithRetry } from "@/lib/http/fetch-with-retry";
import type { CalendarEvent, TodayCalendar } from "@/lib/dashboard/types";
export interface GoogleCalendarService { getTodayCalendar(): Promise<TodayCalendar>; }
export class MockGoogleCalendarService implements GoogleCalendarService {
  constructor(private readonly now = new Date()) {}
  async getTodayCalendar(): Promise<TodayCalendar> { const start = (minutes: number) => new Date(this.now.getTime() + minutes * 60000).toISOString(); const events: CalendarEvent[] = [{ id: "event-design-review", title: "Sportsbook Design Review", startAt: start(48), endAt: start(78), location: "Google Meet" }, { id: "event-personal", title: "Personal", startAt: start(108), endAt: start(138), location: null }, { id: "event-prototype", title: "Review prototype", startAt: start(198), endAt: start(258), location: null }]; return { date: this.now.toISOString().slice(0, 10), events }; }
}

type GoogleCalendarResponse = { items?: Array<{ id?: string; summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string }> };

const REQUEST_TIMEOUT_MS = 6000;
// Two calendar fetches can happen in one call when a 401 forces a token
// re-mint, so each gets half of the wider budget the caller allows.
const REQUEST_BUDGET_MS = 9000;

/**
 * A calendar shared with only "free/busy" permission still lists its events,
 * but Google strips the summary, so there is no title to show. The slot itself
 * is the useful part — when the next meeting is, and how long it runs — so it
 * is labelled rather than left blank or called "Untitled event", which reads
 * like a fault in the dashboard rather than a deliberate privacy boundary.
 */
const BUSY_TITLE = "Busy";

/**
 * Token acquisition lives in google-oauth.ts, not here: `getAccessToken` is called
 * fresh on every request rather than holding a single token, since access tokens
 * expire in about an hour and the caller (get-dashboard.ts) may run this minutes
 * or hours apart. Returning null from the provider (OAuth not configured yet)
 * is treated the same as any other failure — the caller falls back to the mock.
 *
 * Several calendar ids can be supplied and their events are merged into one
 * timeline — a work calendar shared across accounts alongside a personal one,
 * for instance. Each is fetched independently: a calendar the account has lost
 * access to drops out of the merge instead of blanking the whole display, which
 * matters most for exactly the shared calendars that are likeliest to break.
 */
export class GoogleCalendarApiService implements GoogleCalendarService {
  private readonly calendarIds: string[];

  constructor(
    private readonly getAccessToken: (options?: { forceRefresh?: boolean }) => Promise<string | null>,
    calendarIds: string | string[] = "primary",
  ) {
    const requested = (Array.isArray(calendarIds) ? calendarIds : [calendarIds]).map((id) => id.trim()).filter(Boolean);
    // Collapse duplicates so the same calendar named twice is not fetched twice.
    this.calendarIds = requested.length > 0 ? [...new Set(requested)] : ["primary"];
  }

  async getTodayCalendar(): Promise<TodayCalendar> {
    const accessToken = await this.getAccessToken();
    if (!accessToken) throw new Error("Google Calendar is not connected");

    const start = new Date(); start.setHours(0, 0, 0, 0);
    // Load the upcoming week so the dashboard can show the next meeting even
    // when there is nothing scheduled today.
    const end = new Date(start); end.setDate(end.getDate() + 7);

    const results = await Promise.allSettled(this.calendarIds.map((calendarId) => this.loadCalendar(calendarId, accessToken, start, end)));
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    // Only a total failure is worth surfacing: if one calendar of several is
    // unreachable the display is still broadly right, and an error banner over
    // a mostly-correct schedule is less useful than the schedule.
    if (failures.length === this.calendarIds.length) throw failures[0].reason instanceof Error ? failures[0].reason : new Error(String(failures[0].reason));
    for (const failure of failures) console.error("[google-calendar] calendar failed:", failure.reason);

    const events = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    // The same invite can land on two of the merged calendars; Google gives it
    // the same event id in both, so one copy per id and start time survives.
    const deduped = [...new Map(events.map((event) => [`${event.id}|${event.startAt}`, event])).values()];
    deduped.sort((a, b) => a.startAt.localeCompare(b.startAt));

    return { date: start.toISOString().slice(0, 10), events: deduped };
  }

  private async loadCalendar(calendarId: string, accessToken: string, start: Date, end: Date): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({ calendarId, timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "50" });
    const request = (token: string) => fetchWithRetry(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }, { label: "google-calendar", timeoutMs: REQUEST_TIMEOUT_MS, budgetMs: REQUEST_BUDGET_MS });

    let response = await request(accessToken);
    // A 401 means the token is dead regardless of what its cached expiry says.
    // Mint a fresh one and retry once, so the display recovers on the next poll
    // instead of staying broken until the process restarts.
    if (response.status === 401) {
      const refreshed = await this.getAccessToken({ forceRefresh: true });
      if (!refreshed) throw new Error("Google Calendar is not connected");
      response = await request(refreshed);
    }
    if (!response.ok) throw new Error(`Google Calendar request failed for ${calendarId} (${response.status})`);

    const payload = await response.json() as GoogleCalendarResponse;
    return (payload.items ?? []).flatMap((event) => {
      // Google signals an all-day event by sending `date` instead of `dateTime`.
      const allDay = !event.start?.dateTime && Boolean(event.start?.date);
      const startAt = event.start?.dateTime ?? (event.start?.date ? `${event.start.date}T00:00:00.000Z` : null);
      const endAt = event.end?.dateTime ?? (event.end?.date ? `${event.end.date}T23:59:59.000Z` : null);
      return startAt && endAt ? [{ id: event.id ?? crypto.randomUUID(), title: event.summary ?? BUSY_TITLE, startAt, endAt, location: event.location ?? null, allDay }] : [];
    });
  }
}
