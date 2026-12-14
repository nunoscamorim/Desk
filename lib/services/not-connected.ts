import type { AiUsage, Task, TodayCalendar } from "@/lib/dashboard/types";
import type { GoogleCalendarService } from "./google-calendar";
import type { SpotifyService } from "./spotify";
import type { TasksRemindersService } from "./tasks-reminders";

/**
 * Stand-ins for a source the deployed display has no credentials for.
 *
 * Local development uses the mocks instead, so every widget has something to
 * lay out. In production a mock is worse than nothing: its meetings, tasks and
 * tracks look exactly like real ones, so a lost connection reads as a normal
 * day instead of something to fix. These either report the gap, so the display
 * can name it, or hold nothing where there is nothing worth naming.
 */
export class SourceNotConnectedError extends Error {
  constructor(source: string) { super(`${source} is not connected`); this.name = "SourceNotConnectedError"; }
}

export class NotConnectedCalendarService implements GoogleCalendarService {
  async getTodayCalendar(): Promise<TodayCalendar> { throw new SourceNotConnectedError("Google Calendar"); }
}

export class NotConnectedTasksService implements TasksRemindersService {
  async getTasks(): Promise<Task[]> { throw new SourceNotConnectedError("Google Tasks"); }
  async completeTask(): Promise<void> { throw new SourceNotConnectedError("Google Tasks"); }
}

/** Nothing playing and nothing to list; only a control attempt is an error. */
export class NotConnectedSpotifyService implements SpotifyService {
  async getNowPlaying() { return null; }
  async getRecentlyPlayed() { return []; }
  async getPlaylists() { return []; }
  async controlPlayback(): Promise<void> { throw new SourceNotConnectedError("Spotify"); }
}

/** A zero reading flagged as unconnected, which the usage widget shows as "Not connected" rather than 0%. */
export class NotConnectedUsageService {
  async getUsage(): Promise<AiUsage> { return { usedPercent: 0, period: "weekly", resetsAt: new Date().toISOString(), connected: false }; }
}
