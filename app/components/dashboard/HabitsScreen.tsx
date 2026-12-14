"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { HabitIcon } from "@/app/components/habits/HabitIcon";
import { SignInRequiredError } from "@/lib/device/actions";
import { habitCategoryLabel, habitColor } from "@/lib/habits/categories";
import { tracksHydration, windowProgress } from "@/lib/habits/schedule";
import type { HabitOccurrenceView, HabitsToday, HabitStep } from "@/lib/habits/types";
import { formatHabitTime, runHabitAction } from "./HabitsWidget";

export type HabitFocusContext = { occurrenceId: string; stepId: string; habitName: string; targetMinutes: number };

async function fetchToday() {
  const response = await fetch("/api/habits/today", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load habits");
  return response.json() as Promise<HabitsToday>;
}

function statusCopy(occurrence: HabitOccurrenceView) {
  if (occurrence.status === "completed") return `Completed ${occurrence.completedAt ? formatHabitTime(occurrence.completedAt) : ""}`;
  if (occurrence.status === "skipped") return "Skipped";
  if (occurrence.status === "missed") return "Window ended";
  if (occurrence.status === "snoozed" && occurrence.snoozedUntil) return `Later at ${formatHabitTime(occurrence.snoozedUntil)}`;
  return `${formatHabitTime(occurrence.scheduledFor)} · ${occurrence.habit.estimatedDurationMinutes} min`;
}

/**
 * A waiting habit's clock time is the one thing worth scanning the column for,
 * so it is lifted out of the status sentence into a column of its own — the same
 * shape the home widget's rows already use — leaving the sentence to carry only
 * what the time cannot say.
 */
const queueTime = (occurrence: HabitOccurrenceView) => (occurrence.status === "snoozed" && occurrence.snoozedUntil ? occurrence.snoozedUntil : occurrence.scheduledFor);
const queueMeta = (occurrence: HabitOccurrenceView) => (occurrence.status === "snoozed" ? "Moved later" : `${occurrence.habit.estimatedDurationMinutes} min`);

export function HabitsScreen({ onStartFocus }: { onStartFocus?: (context: HabitFocusContext) => void }) {
  const [today, setToday] = useState<HabitsToday | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [confirmingMedication, setConfirmingMedication] = useState<string | null>(null);
  // Half a minute is fine for a bar measured in hours, and it keeps the figure
  // from being stale for the whole 60s between schedule refreshes.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  const load = useCallback(() => void fetchToday().then((next) => { setToday(next); setError(false); }).catch(() => setError(true)), []);
  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60_000);
    const changed = (event: Event) => setToday((event as CustomEvent<HabitsToday>).detail);
    window.addEventListener("habits:changed", changed);
    return () => { window.clearInterval(timer); window.removeEventListener("habits:changed", changed); };
  }, [load]);

  const grouped = useMemo(() => {
    const entries = today?.occurrences ?? [];
    return { later: entries.filter((entry) => ["upcoming", "snoozed"].includes(entry.status) && entry.id !== today?.next?.id), completed: entries.filter((entry) => ["completed", "skipped", "missed"].includes(entry.status)) };
  }, [today]);

  const act = async (occurrenceId: string, action: "complete" | "skip" | "snooze" | "step", extra?: { minutes?: number; stepId?: string }) => {
    setBusy(`${occurrenceId}:${action}`);
    setNeedsSignIn(false);
    // A refused action leaves the schedule itself perfectly readable, so it gets
    // a prompt above the habits instead of replacing them with "unavailable".
    try { setToday(await runHabitAction(occurrenceId, action, extra)); } catch (caught) { if (caught instanceof SignInRequiredError) setNeedsSignIn(true); else setError(true); } finally { setBusy(null); }
  };

  const completeStep = (occurrence: HabitOccurrenceView, step: HabitStep) => {
    if (step.type === "focus" && onStartFocus) { onStartFocus({ occurrenceId: occurrence.id, stepId: step.id, habitName: occurrence.habit.name, targetMinutes: step.targetMinutes }); return; }
    void act(occurrence.id, "step", { stepId: step.id });
  };

  if (error) return <section className="habits-screen habit-screen-message"><HabitIcon name="check" /><h2>Habits are unavailable</h2><p>The latest schedule could not be loaded.</p><button type="button" onClick={load}>Try again</button></section>;
  if (!today) return <section className="habits-screen habit-screen-loading" aria-busy="true"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></section>;
  if (!today.plannedCount) return <section className="habits-screen habit-screen-message"><HabitIcon name="sun" /><h2>Your day is open</h2><p>No habits are scheduled for today. Add one in Admin when you are ready.</p></section>;

  const current = today.next;
  const nextHabit = current ? grouped.later[0] ?? null : null;
  const laterHabits = nextHabit ? grouped.later.slice(1) : grouped.later;
  // Nothing to draw before the window opens — an empty bar and a 0% are two
  // things to read that say the same nothing.
  const elapsed = current && tracksHydration(current.habit) ? windowProgress(current, now) : null;
  const progress = elapsed !== null && elapsed > 0 ? elapsed : null;
  const completeCurrent = () => {
    if (!current) return;
    if (current.habit.category === "medication" && confirmingMedication !== current.id) { setConfirmingMedication(current.id); return; }
    setConfirmingMedication(null);
    void act(current.id, "complete");
  };
  return <section className="habits-screen">
    <div className="habits-day-head"><div><h2>Today’s habits</h2><p>{today.completedCount} of {today.plannedCount} completed</p></div><strong className="habit-day-count">{today.completedCount}<span>/{today.plannedCount}</span></strong></div>
    <div className="habit-day-progress" aria-label={`${today.completedCount} of ${today.plannedCount} habits completed`}><span style={{ width: `${today.plannedCount ? today.completedCount / today.plannedCount * 100 : 0}%` }} /></div>
    {needsSignIn && <p className="habit-action-error" role="status">Sign in to update habits from this screen · <Link href="/admin" className="inline-signin">Sign in</Link></p>}
    <div className="habits-day-layout">
      <div className={`habit-now-column${nextHabit ? " has-next" : ""}`}>
        {current ? <article className={`habit-now${current.timing === "overdue" ? " is-overdue" : ""}`} style={{ "--habit-color": habitColor(current.habit.category), "--habit-progress": `${progress ?? 0}%` } as React.CSSProperties}>
          {progress !== null && <span className="habit-now-fill" aria-hidden="true" />}
          <div className="habit-now-heading"><span className="habit-now-icon"><HabitIcon name={current.habit.icon} /></span><div><p>{current.timing === "overdue" ? "Overdue" : current.status === "snoozed" ? "Saved for later" : "Now"}</p><h3>{current.habit.name}</h3></div><span className="habit-now-clock"><time dateTime={current.scheduledFor}>{formatHabitTime(current.scheduledFor)}</time>{progress !== null && <em aria-label={`${progress}% of the window elapsed`}>{progress}%</em>}</span></div>
          {/* How long the habit stays open is the question the card was silent on,
              and it is the one that decides whether to do it now or tap Later. */}
          <div className="habit-now-meta">
            <span>Open until {formatHabitTime(current.windowEndsAt)}</span>
            <span>{current.habit.estimatedDurationMinutes} min</span>
            <span className="habit-now-category">{habitCategoryLabel(current.habit.category)}</span>
          </div>
          {current.habit.description && <p className="habit-now-description">{current.habit.description}</p>}
          {current.habit.steps.length > 0 && <div className="habit-runner-steps">{current.habit.steps.map((step, index) => { const done = current.completedStepIds.includes(step.id); return <button type="button" className={done ? "done" : ""} disabled={done || busy !== null} key={step.id} onClick={() => completeStep(current, step)}><span>{done ? <HabitIcon name="check" /> : index + 1}</span><strong>{step.title}</strong>{step.type === "focus" && <em>{step.targetMinutes} min · Open Focus</em>}</button>; })}</div>}
          <div className="habit-now-actions"><button type="button" disabled={busy !== null} onClick={() => { setConfirmingMedication(null); void act(current.id, "skip"); }}>Skip today</button><button type="button" disabled={busy !== null} onClick={() => { setConfirmingMedication(null); void act(current.id, "snooze", { minutes: current.habit.reminders.defaultSnoozeMinutes }); }}>Later</button><button className="primary" type="button" disabled={busy !== null} onClick={completeCurrent}><HabitIcon name="check" />{confirmingMedication === current.id ? "Confirm taken" : "Done"}</button></div>
        </article> : <article className="habit-now habit-day-complete"><HabitIcon name="check" /><h3>All clear for today</h3><p>You can come back tomorrow without doing anything else here.</p></article>}
        {nextHabit && <article className="habit-next-preview" style={{ "--habit-color": habitColor(nextHabit.habit.category) } as React.CSSProperties}>
          <span className="habit-next-icon"><HabitIcon name={nextHabit.habit.icon} /></span>
          <div><span>Next habit</span><strong>{nextHabit.habit.name}</strong><small>{queueMeta(nextHabit)} · {habitCategoryLabel(nextHabit.habit.category)}</small>{nextHabit.habit.description && <p>{nextHabit.habit.description}</p>}</div>
          <time dateTime={queueTime(nextHabit)}>{formatHabitTime(queueTime(nextHabit))}</time>
        </article>}
        <article className="habit-weekly-streak" aria-label={`${today.week.completedDays} active days this week`}>
          <div><span>Weekly streak</span><strong>{today.week.completedDays}<small>/7 days</small></strong></div>
          <ol>{today.week.days.map((day) => { const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long", timeZone: "UTC" }).format(new Date(`${day.date}T12:00:00Z`)); return <li aria-label={`${weekday}: ${day.completed ? "completed" : "not completed"}${day.isToday ? ", today" : ""}`} className={`${day.completed ? "is-complete" : ""}${day.isToday ? " is-today" : ""}`} key={day.date}><span aria-hidden="true">{weekday.slice(0, 1)}</span><i aria-hidden="true" /></li>; })}</ol>
        </article>
      </div>
      <div className="habit-queue-column">
        <div className="habit-queue-head"><h3>Later today</h3><span>{laterHabits.length}</span></div>
        <div className="habit-queue">{laterHabits.length ? laterHabits.map((occurrence) => <article key={occurrence.id}><span className="habit-queue-icon" style={{ "--habit-color": habitColor(occurrence.habit.category) } as React.CSSProperties}><HabitIcon name={occurrence.habit.icon} /></span><div><strong>{occurrence.habit.name}</strong><span>{queueMeta(occurrence)} · <em className="habit-queue-category">{habitCategoryLabel(occurrence.habit.category)}</em></span></div><time dateTime={queueTime(occurrence)}>{formatHabitTime(queueTime(occurrence))}</time></article>) : <p>Nothing else is waiting.</p>}</div>
        <div className="habit-queue-head completed"><h3>Finished</h3><span>{grouped.completed.length}</span></div>
        <div className="habit-queue habit-finished">{grouped.completed.map((occurrence) => <article key={occurrence.id} className={occurrence.status === "completed" ? "is-done" : ""}><span className="habit-queue-icon"><HabitIcon name={occurrence.status === "completed" ? "check" : occurrence.habit.icon} /></span><div><strong>{occurrence.habit.name}</strong><span>{statusCopy(occurrence)}</span></div></article>)}</div>
      </div>
    </div>
  </section>;
}
