// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { dayKey } from "../lib/calendar";
import { capital, clock, dates, day, minutes, time } from "../lib/format";
import { cardioPart, separateSessions, weightsOf } from "../lib/cardio";
import { lastWorkingSet, RIR } from "../lib/feedback";
import { muscleSets } from "../lib/muscles";
import { byWeek, monday, weeksAgo } from "../lib/plan";
import { mainRecords } from "../lib/records";
import { loggedName } from "../lib/search";
import type { RecordEvent } from "../lib/stats";
import { nowIso } from "../lib/ids";
import { LOCAL_BUILD } from "../lib/local";
import { other } from "../lib/other";
import { ask } from "../lib/question";
import { activeWorkout, getState, reopenWorkout, save } from "../lib/store";
import { timedText } from "../lib/tracking";
import type { WorkoutHeart } from "../lib/heart";
import { e1rm, summarize, timeline } from "../lib/workout";
import { BodyMap } from "./BodyMap";
import { type Activity, activityPath, otherActivities, YearCalendar } from "./Calendar";
import { partLine, useCardio } from "./Cardio";
import { AskAbout, AssistantButton } from "./Chat";
import { type Done, DoneRow } from "./DoneRow";
import { HeartCard } from "./Heart";
import { FeedbackShown, WorkoutComments, WorkoutFeedbackCard } from "./Coach";
import { MonthCalendar } from "./MonthCalendar";
import { NextLoads } from "./NextLoads";
import { recordText, useStats } from "./Progress";
import { SetTable, showsSpeed } from "./SetTable";
import { weekTitle } from "./WeekMap";
import { ExerciseTile, Groups, GroupTag, Icon, Lines, navigate, Page, setsText, useLocale, useNameLocale, useStore, useT, useUnits } from "../ui";

interface WorkoutStats {
  records: RecordEvent[];
  previous_same_routine: { duration_s: number | null; sets: number; volume_kg: number } | null;
  heart?: WorkoutHeart | null;
}

const FILTERS = ["all", "weights", "cardio"] as const;

type Entry = { started_at: string } & Done;

/** Weeks listed before the button that shows more: with years of training the page stays short. */
const WEEKS = 5;

interface Shown {
  filter: (typeof FILTERS)[number];
  /** The month of the calendar; null is the one in progress. */
  month: number | null;
  day: string | null;
  year: boolean;
  weeks: number;
}

/** What the page shows, kept while its workouts and the other tabs are looked at. */
let left: Shown = { filter: "all", month: null, day: null, year: false, weeks: WEEKS };

/**
 * The calendar finds a day, the list below shows what was done. A day chosen brings the list to that day, then to the
 * rest of its week; another month brings it to the last week of that month. Without a choice it starts from the latest.
 */
export function History() {
  const state = useStore();
  const t = useT();
  const locale = useLocale();
  const cardio = useCardio();
  const activity = useStats<Activity>(activityPath).data;
  const [shown, setShown] = useState(left);
  const { filter, day: chosen } = shown;
  const show = (next: Partial<Shown>) => {
    left = { ...left, ...next };
    setShown(left);
  };
  const choose = (day: string | null) => {
    const date = day ? new Date(`${day}T12:00:00`) : null;
    show({ day, year: false, weeks: WEEKS, ...(shown.year && date ? { month: new Date(date.getFullYear(), date.getMonth(), 1).getTime() } : {}) });
  };
  const workouts = [...state.workouts.values()].filter((w) => !w.deleted_at && w.id !== state.activeWorkoutId);
  const entries: Entry[] = [
    ...workouts
      .map((workout) => ({ started_at: workout.started_at, workout, part: cardioPart(workout, state.exercises) }))
      .filter(({ part }) => (filter === "cardio" ? part : filter === "weights" ? !part?.only : true)),
    ...(filter === "weights" ? [] : separateSessions(cardio.sessions, workouts, state.exercises).map((c) => ({ started_at: c.started_at, cardio: c }))),
  ];
  const now = new Date();
  const month = shown.month !== null ? new Date(shown.month) : new Date(now.getFullYear(), now.getMonth(), 1);
  const seconds = (e: Entry) =>
    ("cardio" in e ? e.cardio.summary?.duration_s : e.part && filter === "cardio" ? e.part.durationS : summarize(e.workout).durationS) ?? 0;
  const values = new Map<string, number>();
  for (const e of entries) {
    const key = dayKey(new Date(e.started_at));
    // Done but without a length: still a day of training.
    values.set(key, (values.get(key) ?? 0) + Math.max(1, seconds(e)));
  }
  const oldest = entries.length ? new Date(Math.min(...entries.map((e) => Date.parse(e.started_at)))) : now;
  const until = chosen
    ? monday(new Date(`${chosen}T12:00:00`), -1)
    : shown.month !== null
      ? monday(new Date(month.getFullYear(), month.getMonth() + 1, 0), -1)
      : null;
  // The day chosen comes first, then the others of its week and the weeks before.
  const ofDay = entries.filter((e) => dayKey(new Date(e.started_at)) === chosen);
  const outside = chosen && filter !== "weights" ? otherActivities(activity, chosen, t) : [];
  const weeks = byWeek(entries.filter((e) => !ofDay.includes(e) && (!until || new Date(e.started_at) < until)));
  const summary = (items: Entry[]) => {
    const n = items.length;
    const spent = items.reduce((sum, e) => sum + seconds(e), 0);
    const count = n === 1 ? t(filter === "cardio" ? "progress.cardioOne" : "history.countOne") : t(filter === "cardio" ? "progress.cardioCount" : "history.count", { n });
    return [count, spent > 0 && minutes(spent)].filter(Boolean).join(" · ");
  };
  const weekday = (iso: string) => capital(new Date(iso).toLocaleDateString(dates(locale), { weekday: "short", day: "numeric" }));
  const rows = (items: Entry[], named = false) => (
    <div className="rows many">
      {items.map((entry) => (
        <DoneRow key={"cardio" in entry ? entry.cardio.id : entry.workout.id} item={entry} day={named ? undefined : weekday(entry.started_at)} cardio={filter === "cardio"} onOpen={navigate} />
      ))}
    </div>
  );
  const ofMonth = entries.filter((e) => {
    const d = new Date(e.started_at);
    return d.getFullYear() === month.getFullYear() && d.getMonth() === month.getMonth();
  });
  return (
    <Page title={t("nav.history")} actions={<AssistantButton />}>
      {(entries.length > 0 || filter !== "all") && (
        <div className="chips">
          {FILTERS.map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => show({ filter: f })}>
              {t(f === "cardio" ? "cardio.title" : `history.${f}`)}
            </button>
          ))}
        </div>
      )}
      {entries.length === 0 && <p className="muted">{filter === "cardio" ? t(LOCAL_BUILD ? "local.noCardio" : "cardio.empty") : t(other() ? "history.emptyOther" : "history.empty")}</p>}
      {cardio.failed && filter !== "weights" && <p className="muted">{t("history.cardioOffline")}</p>}
      {entries.length > 0 && shown.year && (
        <>
          <button className="return" onClick={() => show({ year: false })}>
            <Icon name="back" size={20} />
            {t("month.close")}
          </button>
          <YearCalendar first={weeksAgo(oldest, now)} only={filter === "all" ? undefined : filter} onDay={choose} />
        </>
      )}
      {entries.length > 0 && (
        <div className={shown.year ? undefined : "with-map"}>
          {!shown.year && (
            <MonthCalendar
              month={month}
              first={new Date(oldest.getFullYear(), oldest.getMonth(), 1)}
              values={values}
              others={new Set(filter === "weights" ? [] : activity?.days.map((d) => d.date))}
              chosen={chosen}
              note={summary(ofMonth)}
              onMonth={(m) => show({ month: m.getTime(), day: null, weeks: WEEKS })}
              onDay={choose}
              onYear={() => show({ year: true })}
              onLatest={chosen || shown.month !== null ? () => show({ month: null, day: null, weeks: WEEKS }) : undefined}
            />
          )}
          <div className="stack">
            {chosen && (
              <section>
                <h2>{capital(new Date(`${chosen}T12:00:00`).toLocaleDateString(dates(locale), { weekday: "long", day: "numeric", month: "long" }))}</h2>
                                {ofDay.length > 0 ? rows(ofDay, true) : outside.length === 0 && <p className="muted">{capital(t("calendar.rest"))}</p>}
                {outside.length > 0 && <p className="muted">{t("calendar.others")}: {outside.join(" · ")}</p>}
              </section>
            )}
            {weeks.slice(0, shown.weeks).map(({ monday: start, items }) => (
              <section key={start.getTime()}>
                <h2>
                  {chosen && weeksAgo(start, now) === weeksAgo(new Date(`${chosen}T12:00:00`), now) ? (
                    t("history.restOfWeek")
                  ) : (
                    <>
                      {weekTitle(start, t, locale)}
                      <small>{summary(items)}</small>
                    </>
                  )}
                </h2>
                {rows(items)}
              </section>
            ))}
            {weeks.length > shown.weeks && (
              <button className="big" onClick={() => show({ weeks: shown.weeks + WEEKS })}>
                {t("history.older")}
              </button>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}

export function WorkoutDetail(props: { id: string }) {
  const state = useStore();
  const t = useT();
  const locale = useLocale();
  const u = useUnits();
  const naming = useNameLocale();
  const w = state.workouts.get(props.id);
  const synced = w !== undefined && !state.pending.has(`workout:${w.id}`);
  const { data: stats } = useStats<WorkoutStats>(synced ? `/api/v1/stats/workouts/${w.id}?v=${encodeURIComponent(w.updated_at)}` : null);
  if (!w || w.deleted_at) return <Page title={t("nav.history")} back="/history">{null}</Page>;
  const correctable = w.ended_at && !other();
  const s = summarize(w);
  const part = cardioPart(w, state.exercises);
  const rows = timeline(w);
  const recordings = w.exercises.flatMap((e) => e.sets.filter((x) => x.cardio_session_id));
  const worked = muscleSets([w], state.exercises);
  const refs = new Map(w.exercises.map((e) => [e.exercise.id, e.exercise]));
  const recordName = (r: RecordEvent) => {
    const ref = refs.get(r.exercise_id);
    return ref ? loggedName(ref, state.exercises, naming) : r.exercise;
  };
  return (
    <Page
      title={w.name}
      back="/history"
      actions={
        // One at a time: another workout may be in progress, or this one still waiting to be sent.
        correctable && (
          <button
            disabled={activeWorkout(state) !== undefined || !synced}
            onClick={() => {
              reopenWorkout(w);
              navigate("/workout");
            }}
          >
            {t("history.reopen")}
          </button>
        )
      }
    >
      <p className="muted">
        {capital(day(w.started_at, locale, w.time_zone))} · {time(w.started_at, locale, w.time_zone)}
      </p>
      {correctable && activeWorkout(state) !== undefined && <p className="muted">{t("history.reopenLater")}</p>}
      <div className="cols result-first">
      <div>
      {Object.keys(worked).length > 0 && (
        <section className="stagewide brief">
          <BodyMap sets={worked} full={6} />
        </section>
      )}
      <div className="facts">
        <div>
          <b>{s.durationS !== null ? minutes(s.durationS) : "–"}</b>
          <span>{t("history.duration")}</span>
        </div>
        {!part?.only && (
          <>
            <div>
              <b>{summarize(weightsOf(w, state.exercises)).sets}</b>
              <span>{capital(t("home.sets"))}</span>
            </div>
            <div>
              <b>{u.total(s.volumeKg)}</b>
              <span>{t("history.volume")}</span>
              {s.warmupKg > 0 && <small>{t("history.warmup", { volume: u.total(s.warmupKg) })}</small>}
            </div>
          </>
        )}
        {part && partLine(part, u) && (
          <div>
            <b>{part.only && part.distanceM ? partLine({ durationS: 0, distanceM: part.distanceM }, u) : partLine(part, u)}</b>
            <span>{t(part.only && part.distanceM ? "cardio.distance" : "cardio.title")}</span>
          </div>
        )}
      </div>
      {stats?.previous_same_routine && !part?.only && (
        <p className="muted">
          {t("history.previous", {
            duration: stats.previous_same_routine.duration_s !== null ? minutes(stats.previous_same_routine.duration_s) : "–",
            sets: setsText(t, stats.previous_same_routine.sets),
            volume: u.total(stats.previous_same_routine.volume_kg),
          })}
        </p>
      )}
      {other() && w.notes && <p>{w.notes}</p>}
      {stats && stats.records.length > 0 && (
        <section className="panel">
          <b className="tag">{t("record.title")}</b>
          <ul>
            {mainRecords(stats.records).map((r, i) => (
              <li key={i}>
                {recordName(r)}: {recordText(t, u, r)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {w.routine_id && w.ended_at && <NextLoads key={`next-${w.id}`} routine={state.routines.get(w.routine_id)} workoutId={w.id} />}
      {synced && <WorkoutComments id={w.id} />}
      {other() ? <FeedbackShown workout={w} /> : <WorkoutFeedbackCard key={w.id} workout={w} />}
      <div className="stack after">
      {stats?.heart && <HeartCard heart={stats.heart} workout={w} />}
      {rows.length > 1 && (
        <details>
          <summary>{t("history.timeline")}</summary>
          <p className="muted">{t("history.timelineHelp")}</p>
          <table className="timeline">
            <tbody>
              {rows.map((r) => {
                const over = r.plannedRestS !== null && !r.changeover ? r.sincePreviousS - r.plannedRestS : 0;
                const detail = [
                  r.warmup && t("set.warmup"),
                  r.changeover && t("history.changeover"),
                  over > 60 && t("history.over", { time: clock(over) }),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr key={r.setId} className={over > 60 ? "slow" : ""}>
                    <td>{time(r.endedAt, locale, w.time_zone)}</td>
                    <td>
                      {state.exercises.has(r.exerciseId) || refs.has(r.exerciseId) ? loggedName(refs.get(r.exerciseId)!, state.exercises, naming) : r.exerciseName} {r.number}
                      {detail && <small className={`detail${over > 60 ? "" : " muted"}`}>{detail}</small>}
                    </td>
                    <td className="right">{clock(r.sincePreviousS)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
      </div>
      </div>
      <div>
      <h2>{t("history.sets")}</h2>
      <div className="rows">
        <Groups items={w.exercises} keyOf={(e) => e.id}>
        {(e, tag) => {
          const best = e1rm(e.sets);
          const left = lastWorkingSet(e)?.rir;
          const name = loggedName(e.exercise, state.exercises, naming);
          return (
            // The whole block opens the trend; the button in it is for the keyboard and for screen readers.
            <div key={e.id} className="done-exercise" onClick={() => navigate(`/exercise/${e.exercise.id}`)}>
              <button className="row">
                <ExerciseTile exercise={e.exercise} />
                <span className="grow">
                  <b>
                    <GroupTag tag={tag} />
                    {name}
                  </b>
                  {best !== null && <small>{t("history.e1rm", { load: u.weight(best) })}</small>}
                  {left != null && <small>{t("history.repsLeft", { n: `${left}${left >= RIR.at(-1)! ? "+" : ""}` })}</small>}
                </span>
                <Icon name="next" size={20} />
              </button>
              {/* Without a routine the note was written that day: it needs no name. */}
              {e.notes && (
                <p className="session-note">
                  {e.planned_key && <small>{t("workout.noteRoutineShort")}</small>} {e.notes}
                </p>
              )}
              {e.session_notes && (
                <p className="session-note">
                  <small>{t("workout.noteSessionShort")}</small> {e.session_notes}
                </p>
              )}
              <SetTable item={e} name={name} />
            </div>
          );
        }}
        </Groups>
      </div>
      {w.ended_at && !other() && !part?.only && (
        <button className="big" onClick={() => navigate(`/history/${w.id}/routine`)}>
          {t("past.title")}
        </button>
      )}
      {w.exercises.some(showsSpeed) && (
        <div>
          <p className="muted">{t("history.push")}</p>
          <details>
            <summary>{t("history.pushHow")}</summary>
            <Lines text={t("history.pushHelp")} />
          </details>
        </div>
      )}
      {recordings.map((x) => (
        <button key={x.id} className="banner" onClick={() => navigate(`/cardio/${x.cardio_session_id}`)}>
          {t("history.recording")} · {timedText(x, u)}
          <Icon name="next" size={20} />
        </button>
      ))}
      </div>
      </div>
      {correctable && synced && <AskAbout label={t("chat.openWorkout")} words={t("chat.aboutWorkout", { name: w.name, day: day(w.started_at, locale, w.time_zone) })} />}
      {correctable && (
        <button
          className="big danger"
          onClick={async () => {
            if (!(await ask({ text: t("history.deleteConfirm"), action: t("history.delete"), danger: true }))) return;
            const now = nowIso();
            save("workout", { ...(getState().workouts.get(w.id) ?? w), updated_at: now, deleted_at: now });
            navigate("/history", { replace: true });
          }}
        >
          {t("history.delete")}
        </button>
      )}
    </Page>
  );
}
