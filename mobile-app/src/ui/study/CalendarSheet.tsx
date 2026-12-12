import { useEffect, useMemo, useState } from "react";
import { chevronBack, chevronForward } from "ionicons/icons";
import { Btn, Ico, Sheet } from "../kit";
import { WEEKDAYS_LONG, WEEKDAY_INITIALS, fmtDayLong, fmtMonthYear, monthGrid, parts, shiftMonth, weekdayOrder, type Ymd } from "../../core/study/dates";
import { occurrencesBetween } from "../../core/study/planner";
import type { StudySession } from "../../core/study/types";

const MIN_YEAR = 1970, MAX_YEAR = 2199;

/** A month calendar for jumping to any date. A dot marks the days that have study sessions. */
export default function CalendarSheet({ open, value, today, weekStart, sessions, onPick, onClose }: {
  open: boolean; value: Ymd; today: Ymd; weekStart: number; sessions: readonly StudySession[]; onPick: (ymd: Ymd) => void; onClose: () => void;
}) {
  const [view, setView] = useState(() => ({ y: parts(value).y, m: parts(value).m }));
  useEffect(() => { if (open) setView({ y: parts(value).y, m: parts(value).m }); }, [open, value]);
  const grid = useMemo(() => monthGrid(view.y, view.m, weekStart), [view, weekStart]);
  const marked = useMemo(() => new Set(occurrencesBetween(sessions, grid[0][0].ymd, grid[5][6].ymd).map((o) => o.date)), [sessions, grid]);
  const canBack = view.y > MIN_YEAR || view.m > 1, canForward = view.y < MAX_YEAR || view.m < 12;

  return (
    <Sheet open={open} onClose={onClose} title="Pick a date">
      <div className="row between">
        <button className="iconbtn" aria-label="Previous month" disabled={!canBack} onClick={() => setView(shiftMonth(view.y, view.m, -1))}><Ico n={chevronBack} /></button>
        <h2 aria-live="polite">{fmtMonthYear(view.y, view.m)}</h2>
        <button className="iconbtn" aria-label="Next month" disabled={!canForward} onClick={() => setView(shiftMonth(view.y, view.m, 1))}><Ico n={chevronForward} /></button>
      </div>
      <div className="sp-cal" role="grid" aria-label={fmtMonthYear(view.y, view.m)}>
        {weekdayOrder(weekStart).map((w) => <div className="dow" key={w} aria-label={WEEKDAYS_LONG[w]}>{WEEKDAY_INITIALS[w]}</div>)}
        {grid.flat().map((c) => (
          <button
            key={c.ymd} type="button"
            className={`${c.inMonth ? "" : "out"} ${c.ymd === today ? "today" : ""} ${c.ymd === value ? "on" : ""} ${marked.has(c.ymd) ? "has" : ""}`}
            aria-pressed={c.ymd === value} aria-label={`${fmtDayLong(c.ymd)}${marked.has(c.ymd) ? ", has study sessions" : ""}`}
            onClick={() => onPick(c.ymd)}
          >{parts(c.ymd).d}</button>
        ))}
      </div>
      <p className="tiny muted">A dot under a date means study sessions are planned on that day.</p>
      <Btn kind="soft" block onClick={() => onPick(today)}>Go to today</Btn>
    </Sheet>
  );
}
