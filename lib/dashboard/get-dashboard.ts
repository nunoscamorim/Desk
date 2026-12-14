import { CoolifyApiService, getServiceConfiguration, GoogleCalendarApiService, EmptyCalendarService, GoogleTasksApiService, IcalCalendarApiService, MockAppleCalendarService, MockClaudeCodeUsageService, MockCodexUsageService, MockCoolifyService, MockGoogleCalendarService, MockOpencodeUsageService, MockSpotifyService, MockTasksRemindersService, MockWeatherService, OpenMeteoApiService, OpencodeGoUsageService, opencodeStoreAvailable, SpotifyApiService, type AppleCalendarService, type ClaudeCodeUsageService, type CodexUsageService, type CoolifyService, type GoogleCalendarService, type IcalCalendarService, type OpencodeUsageService, type SpotifyService, type TasksRemindersService, type WeatherService } from "@/lib/services";
import { readServiceCredentials } from "@/lib/services/credential-store";
import { getGoogleAccessToken, GoogleReauthRequiredError } from "@/lib/services/google-oauth";
import { NotConnectedCalendarService, NotConnectedSpotifyService, NotConnectedTasksService, NotConnectedUsageService, SourceNotConnectedError } from "@/lib/services/not-connected";
import { getSpotifyAccessToken } from "@/lib/services/spotify-oauth";
import type { DashboardData, SourceIssue } from "./types";

/**
 * Mocks are for local development only, where they give every widget something
 * to lay out. On the deployed display an unconnected source is reported as such
 * instead (see not-connected.ts): a mock there is indistinguishable from real
 * data, which is how a lost connection used to pass for a normal day.
 */
const isProduction = process.env.NODE_ENV === "production";

export type DashboardServices = { weather: WeatherService; googleCalendar: GoogleCalendarService; appleCalendar: AppleCalendarService; icalCalendar: IcalCalendarService; spotify: SpotifyService; tasks: TasksRemindersService; codexUsage: CodexUsageService; claudeCodeUsage: ClaudeCodeUsageService; opencodeUsage: OpencodeUsageService; coolify: CoolifyService };

// A calendar call may have to mint a fresh access token before it can fetch, so
// it gets a wider budget than a plain single-request service — otherwise the one
// poll per hour that lands on a token refresh times out and shows nothing.
const CALENDAR_TIMEOUT_MS = 15000;

/**
 * Runs a service call, substituting a fallback if it fails or overruns.
 *
 * The reason is always logged: every integration here degrades into plausible
 * looking data, so a silent failure is indistinguishable from a working service
 * on the display itself, and the server log is the only place the truth can
 * surface.
 */
async function settle<T>(label: string, operation: Promise<T>, timeoutMs = 6000): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return { ok: true, value: await Promise.race([operation, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(`Service timeout after ${timeoutMs}ms`)), timeoutMs); })]) };
  } catch (error) {
    console.error(`[dashboard] ${label} unavailable, using fallback:`, error instanceof Error ? error.message : error);
    return { ok: false, error };
  } finally { clearTimeout(timer); }
}

async function withFallback<T>(label: string, operation: Promise<T>, fallback: T, timeoutMs = 6000): Promise<T> {
  const result = await settle(label, operation, timeoutMs);
  return result.ok ? result.value : fallback;
}

/**
 * What the display should say about a source that failed, in place of its empty
 * state. Worded for the person standing at the desk, so it names where the fix
 * is rather than quoting the upstream error, which stays in the server log.
 */
function describeIssue(source: string, error: unknown): SourceIssue {
  const detail = error instanceof Error ? error.message : String(error);
  // Matched on the text too: Google Tasks folds per-list failures into one
  // combined error, so a dead grant can arrive wrapped rather than as itself.
  if (error instanceof GoogleReauthRequiredError || detail.includes("must be reconnected")) return { kind: "reconnect", message: "Google is disconnected. Reconnect it in Admin › Credentials." };
  if (error instanceof SourceNotConnectedError || detail.includes("is not connected")) return { kind: "not-connected", message: `${source} isn’t connected. Connect it in Admin › Credentials.` };
  if (detail.includes("access refused")) return { kind: "reconnect", message: "Google refused access to Tasks. Enable the Tasks API, then reconnect in Admin › Credentials." };
  return { kind: "unavailable", message: `Couldn’t reach ${source}. Trying again shortly.` };
}

/**
 * Picks the Google Calendar backend. The OAuth-connected path (a stored refresh
 * token, minted fresh on every request via getGoogleAccessToken) is preferred —
 * it is the "permanent access" path that survives hourly access-token expiry.
 * GOOGLE_CALENDAR_ACCESS_TOKEN stays supported as a legacy escape hatch for
 * anyone who'd rather paste a token by hand, but it expires in ~1hr and is not
 * refreshed, so it is only really useful for a quick manual test.
 */
async function buildGoogleCalendarService(configuration: ReturnType<typeof getServiceConfiguration>): Promise<GoogleCalendarService> {
  const credentials = await readServiceCredentials();
  // A calendar id saved in Admin › Credentials overrides the environment, and
  // accepts the same comma-separated list, so extra calendars can be added
  // without a redeploy.
  const storedIds = (credentials.googleCalendarId ?? "").split(/[\n,]/).map((id) => id.trim()).filter(Boolean);
  const calendarIds = storedIds.length > 0 ? storedIds : configuration.googleCalendar.calendarIds;
  if (credentials.googleRefreshToken) return new GoogleCalendarApiService((options) => getGoogleAccessToken(options), calendarIds);
  if (configuration.googleCalendar.accessToken) {
    const token = configuration.googleCalendar.accessToken;
    // This token cannot be re-minted, so the 401 retry has nothing to fall back
    // on: once Google expires it (~1hr from issue) the calendar stays down until
    // someone pastes a new one. Say so plainly — from the display alone this is
    // indistinguishable from the self-healing OAuth path.
    console.warn("[google-calendar] using GOOGLE_CALENDAR_ACCESS_TOKEN, which expires in ~1hr and is never refreshed. Connect the account in /admin/credentials for access that renews itself.");
    return new GoogleCalendarApiService(async () => token, calendarIds);
  }
  return isProduction ? new NotConnectedCalendarService() : new MockGoogleCalendarService();
}

export async function buildSpotifyService(configuration: ReturnType<typeof getServiceConfiguration>): Promise<SpotifyService> {
  const credentials = await readServiceCredentials();
  if (credentials.spotifyClientId && credentials.spotifyClientSecret && credentials.spotifyRefreshToken) {
    return new SpotifyApiService(() => getSpotifyAccessToken());
  }
  if (configuration.spotify.accessToken) {
    const token = configuration.spotify.accessToken;
    return new SpotifyApiService(async () => token);
  }
  return isProduction ? new NotConnectedSpotifyService() : new MockSpotifyService();
}

/**
 * Tasks reuse the calendar's Google connection rather than carrying credentials
 * of their own, so connecting the account once covers both. Without that
 * connection there is nothing to read and the mock stays in place.
 */
export async function buildTasksService(configuration: ReturnType<typeof getServiceConfiguration>): Promise<TasksRemindersService> {
  const credentials = await readServiceCredentials();
  if (!credentials.googleRefreshToken) return isProduction ? new NotConnectedTasksService() : new MockTasksRemindersService();
  return new GoogleTasksApiService((options) => getGoogleAccessToken(options), configuration.googleTasks.lists);
}

export const buildDashboardServices = async (): Promise<DashboardServices> => {
  const configuration = getServiceConfiguration();
  // ICS feeds win when configured: they cover the same calendars without the
  // OAuth token lifecycle, and running both backends at once would list the
  // same meeting twice (provider ids differ, so they cannot be deduped).
  const usingIcalFeeds = configuration.icalCalendar.feedUrls.length > 0;
  return {
    weather: new OpenMeteoApiService(configuration.weather.location, configuration.weather.latitude, configuration.weather.longitude),
    googleCalendar: usingIcalFeeds ? new EmptyCalendarService() : await buildGoogleCalendarService(configuration),
    icalCalendar: usingIcalFeeds ? new IcalCalendarApiService(configuration.icalCalendar.feedUrls) : new EmptyCalendarService(),
    appleCalendar: new MockAppleCalendarService(),
    spotify: await buildSpotifyService(configuration),
    tasks: await buildTasksService(configuration),
    // Codex and Claude Code have no real reader yet, so outside development they
    // can only ever be "not connected"; the mocks' 74% and 51% were fiction.
    codexUsage: isProduction ? new NotConnectedUsageService() : new MockCodexUsageService(),
    claudeCodeUsage: isProduction ? new NotConnectedUsageService() : new MockClaudeCodeUsageService(),
    // The opencode store is a file on the machine running opencode; a server
    // without one has nothing to read, which is not the same as 0% used.
    opencodeUsage: opencodeStoreAvailable() ? new OpencodeGoUsageService() : new NotConnectedUsageService(),
    coolify: configuration.coolify.url ? new CoolifyApiService(configuration.coolify.url, configuration.coolify.token) : new MockCoolifyService(),
  };
};

// Kept for anything still constructing services synchronously (e.g. ad hoc scripts);
// the real dashboard route always awaits buildDashboardServices() instead so the
// OAuth-backed calendar is available.
export const mockDashboardServices = (): DashboardServices => { const configuration = getServiceConfiguration(); return { weather: new OpenMeteoApiService(configuration.weather.location, configuration.weather.latitude, configuration.weather.longitude), googleCalendar: configuration.googleCalendar.accessToken ? new GoogleCalendarApiService(async () => configuration.googleCalendar.accessToken ?? null, configuration.googleCalendar.calendarIds) : new MockGoogleCalendarService(), appleCalendar: new MockAppleCalendarService(), icalCalendar: configuration.icalCalendar.feedUrls.length > 0 ? new IcalCalendarApiService(configuration.icalCalendar.feedUrls) : new EmptyCalendarService(), spotify: configuration.spotify.accessToken ? new SpotifyApiService(async () => configuration.spotify.accessToken ?? null) : new MockSpotifyService(), tasks: new MockTasksRemindersService(), codexUsage: new MockCodexUsageService(), claudeCodeUsage: new MockClaudeCodeUsageService(), opencodeUsage: new MockOpencodeUsageService(), coolify: configuration.coolify.url ? new CoolifyApiService(configuration.coolify.url, configuration.coolify.token) : new MockCoolifyService() }; };

export async function getDashboard(services?: DashboardServices): Promise<DashboardData> {
  const resolvedServices = services ?? (await buildDashboardServices());
  return getDashboardWithServices(resolvedServices);
}

async function getDashboardWithServices(services: DashboardServices): Promise<DashboardData> {
  const emptyDay = () => ({ date: new Date().toISOString().slice(0, 10), events: [] });
  const [weather, googleCalendarResult, appleCalendar, icalCalendarResult, spotifyNowPlaying, spotifyRecentlyPlayed, spotifyPlaylists, tasksResult, codexUsage, claudeCodeUsage, opencodeUsage, coolify] = await Promise.all([
    withFallback("weather", services.weather.getCurrentWeather(), await new MockWeatherService().getCurrentWeather()),
    // Falls back to an empty schedule rather than mock events, and records why:
    // a broken calendar must never show invented meetings that look exactly like
    // real ones, and it must not pass for a free day either — the issue is what
    // lets the display say "disconnected" instead of "nothing scheduled".
    settle("google-calendar", services.googleCalendar.getTodayCalendar(), CALENDAR_TIMEOUT_MS),
    withFallback("apple-calendar", services.appleCalendar.getTodayCalendar(), emptyDay()),
    settle("ical-calendar", services.icalCalendar.getTodayCalendar(), CALENDAR_TIMEOUT_MS),
    withFallback("spotify", services.spotify.getNowPlaying(), null),
    withFallback("spotify-recent", services.spotify.getRecentlyPlayed(), []),
    withFallback("spotify-playlists", services.spotify.getPlaylists(), []),
    // CalDAV walks three discovery hops before the first reminder is read, so
    // this shares the calendar's wider budget rather than a single-call one.
    settle("tasks", services.tasks.getTasks(), CALENDAR_TIMEOUT_MS),
    withFallback("codex-usage", services.codexUsage.getUsage(), { usedPercent: 0, period: "weekly" as const, resetsAt: new Date().toISOString() }),
    withFallback("claude-code-usage", services.claudeCodeUsage.getUsage(), { usedPercent: 0, period: "weekly" as const, resetsAt: new Date().toISOString() }),
    withFallback("opencode-usage", services.opencodeUsage.getUsage(), { usedPercent: 0, period: "weekly" as const, resetsAt: new Date().toISOString() }),
    withFallback("coolify", services.coolify.getStatus(), { status: "unknown", version: null, checkedAt: new Date().toISOString() }),
  ]);
  const googleCalendar = googleCalendarResult.ok ? googleCalendarResult.value : emptyDay();
  const icalCalendar = icalCalendarResult.ok ? icalCalendarResult.value : emptyDay();
  const tasks = tasksResult.ok ? tasksResult.value : [];
  const issues: DashboardData["issues"] = {
    calendar: !googleCalendarResult.ok ? describeIssue("Google Calendar", googleCalendarResult.error) : !icalCalendarResult.ok ? describeIssue("the calendar feeds", icalCalendarResult.error) : null,
    tasks: tasksResult.ok ? null : describeIssue("Google Tasks", tasksResult.error),
  };
  // Ordered by instant rather than as text: these feeds do not agree on whether
  // a timestamp carries a UTC "Z" or a local offset, and two spellings of the
  // same moment do not sort against each other correctly as strings.
  const events = [...googleCalendar.events, ...appleCalendar.events, ...icalCalendar.events].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
  const todaysCalendar = { date: googleCalendar.date, events };
  const now = Date.now();
  // All-day entries — holidays, birthdays, out-of-office — are not something to
  // count down to, and one running for the whole day would otherwise sit in this
  // slot and hide the actual next meeting. They still appear in the schedule.
  //
  // A meeting already under way is skipped for the same reason. Everything that
  // reads this slot counts down to a *start* — the header's "Up next in 12
  // minutes", the widget's clock — so keeping a running meeting here showed a
  // frozen 0:00 for its whole duration and hid the meeting after it.
  const nextEvent = events.find((event) => !event.allDay && new Date(event.startAt).getTime() > now);
  const nextMeeting = nextEvent ? { ...nextEvent, minutesUntil: Math.ceil((new Date(nextEvent.startAt).getTime() - now) / 60000) } : null;

  return {
    generatedAt: new Date().toISOString(),
    weather,
    nextMeeting,
    todaysCalendar,
    spotifyNowPlaying,
    spotifyRecentlyPlayed,
    spotifyPlaylists,
    tasks,
    codexUsage,
    claudeCodeUsage,
    opencodeUsage,
    coolify,
    issues,
  };
}
