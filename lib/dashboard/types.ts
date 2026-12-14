export type Weather = {
  location: string;
  temperatureC: number;
  feelsLikeC: number;
  condition: string;
  highC: number;
  lowC: number;
};

export type CalendarEvent = {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  location: string | null;
  /**
   * All-day and multi-day events. Flagged at the source, where the distinction
   * is still visible, because both kinds are flattened to the same timestamps
   * afterwards and a midnight-to-midnight span cannot be told apart by shape.
   */
  allDay?: boolean;
};

export type Meeting = CalendarEvent & {
  minutesUntil: number;
};

export type TodayCalendar = {
  date: string;
  events: CalendarEvent[];
};

export type SpotifyNowPlaying = {
  isPlaying: boolean;
  track: string;
  artist: string;
  album: string;
  progressMs: number;
  durationMs: number;
  artworkUrl: string | null;
};

export type SpotifyRecentTrack = {
  id: string;
  track: string;
  artist: string;
  artworkUrl: string | null;
  playedAt: string;
};

export type SpotifyPlaylist = {
  id: string;
  name: string;
  artworkUrl: string | null;
  trackCount: number;
};

export type Task = {
  id: string;
  title: string;
  status: "todo" | "in_progress" | "done";
  /** Omitted by sources that have no concept of priority, such as Google Tasks. */
  priority?: "low" | "medium" | "high";
  dueAt: string | null;
  project: string | null;
  /** The task's own description/notes, when the source carries one. */
  notes: string | null;
  /** The source list this task belongs to — opaque, carried through only so
   *  a task can be completed against the right list; never displayed. */
  listId: string | null;
};

export type AiUsage = {
  usedPercent: number;
  period: "daily" | "weekly" | "monthly";
  resetsAt: string;
  /**
   * False when no real source is connected and the reading is a zero
   * placeholder. An optional flag rather than a null reading, so a display
   * still running the previous build keeps rendering through a deploy.
   */
  connected?: boolean;
};

/**
 * Why a source could not be read on this refresh. Shown in place of the empty
 * state, because "nothing scheduled" and "the calendar is broken" otherwise
 * look exactly the same on the display.
 */
export type SourceIssue = {
  /** reconnect: the grant was refused and needs a fresh connect; not-connected: never set up; unavailable: a failure that may clear on its own. */
  kind: "reconnect" | "not-connected" | "unavailable";
  message: string;
};

export type DashboardData = {
  generatedAt: string;
  weather: Weather;
  nextMeeting: Meeting | null;
  todaysCalendar: TodayCalendar;
  spotifyNowPlaying: SpotifyNowPlaying | null;
  spotifyRecentlyPlayed: SpotifyRecentTrack[];
  spotifyPlaylists: SpotifyPlaylist[];
  tasks: Task[];
  codexUsage: AiUsage;
  claudeCodeUsage: AiUsage;
  opencodeUsage: AiUsage;
  coolify: { status: "online" | "offline" | "unknown"; version: string | null; checkedAt: string };
  issues: { calendar: SourceIssue | null; tasks: SourceIssue | null };
};

export interface DashboardProvider {
  getWeather(): Promise<Weather>;
  getNextMeeting(): Promise<Meeting | null>;
  getTodayCalendar(): Promise<TodayCalendar>;
  getSpotifyNowPlaying(): Promise<SpotifyNowPlaying | null>;
  getSpotifyRecentlyPlayed(): Promise<SpotifyRecentTrack[]>;
  getTasks(): Promise<Task[]>;
  getCodexUsage(): Promise<AiUsage>;
  getClaudeCodeUsage(): Promise<AiUsage>;
  getOpencodeUsage(): Promise<AiUsage>;
}
