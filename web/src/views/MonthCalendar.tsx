// SPDX-License-Identifier: AGPL-3.0-or-later
import { dayKey, levelOf, monthGrid, quartiles } from "../lib/calendar";
import { capital, dates } from "../lib/format";
import { Icon, useLocale, useT } from "../ui";

/** A month with its training days, darker the longer they were: a tap on a day chooses it. `values` are the seconds of each day. */
export function MonthCalendar(props: {
  month: Date;
  first: Date;
  values: Map<string, number>;
  others: Set<string>;
  chosen: string | null;
  note: string;
  onMonth: (month: Date) => void;
  onDay: (day: string | null) => void;
  onYear: () => void;
  /** The way back to the latest weeks, when the list starts from others. */
  onLatest?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { month, chosen } = props;
  const now = new Date();
  const today = dayKey(now);
  const limits = quartiles([...props.values.values()]);
  // Weeks still to come have nothing to find: without them the list starts higher.
  const weeks = monthGrid(month).filter((week) => week[0]! <= now);
  const turn = (by: number) => props.onMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const written = (date: Date, options: Intl.DateTimeFormatOptions) => capital(date.toLocaleDateString(dates(locale), options));
  return (
    <section className="month">
      <div className="week-nav">
        <button className="ghost" aria-label={t("month.before")} disabled={month <= props.first} onClick={() => turn(-1)}>
          <Icon name="back" />
        </button>
        <div aria-live="polite">
          <b>{written(month, { month: "long", year: "numeric" })}</b>
          <small className="muted">{props.note}</small>
        </div>
        <button className="ghost" aria-label={t("month.after")} disabled={month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth()} onClick={() => turn(1)}>
          <Icon name="next" />
        </button>
      </div>
      <div className="days-grid">
        {weeks[0]!.map((d) => (
          <small key={d.getDay()} aria-hidden="true">
            {written(d, { weekday: "short" })}
          </small>
        ))}
        {weeks.flat().map((d) => {
          const key = dayKey(d);
          const value = props.values.get(key) ?? 0;
          const cls = [`heat-${levelOf(value, limits)}`, d.getMonth() !== month.getMonth() && "beside", key === today && "today"].filter(Boolean).join(" ");
          return (
            <button key={key} className={cls} disabled={key > today} aria-pressed={key === chosen} aria-label={written(d, { weekday: "long", day: "numeric", month: "long" })} onClick={() => props.onDay(key === chosen ? null : key)}>
              {d.getDate()}
              {props.others.has(key) && <i />}
            </button>
          );
        })}
      </div>
      <div className="under">
        <div aria-hidden="true">
          <span className="legend">
            {t("calendar.less")}
            {[1, 2, 3, 4].map((level) => (
              <i key={level} className={`heat-${level}`} />
            ))}
            {t("calendar.more")}
          </span>
          {weeks.flat().some((d) => props.others.has(dayKey(d))) && (
            <span className="legend">
              <i className="other-day" />
              {t("calendar.others")}
            </span>
          )}
        </div>
        {props.onLatest && <button onClick={props.onLatest}>{t("month.today")}</button>}
        <button onClick={props.onYear}>{t("period.52")}</button>
      </div>
    </section>
  );
}
