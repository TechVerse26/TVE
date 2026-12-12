import { checkmark, repeatOutline, warningOutline } from "ionicons/icons";
import { Banner, Btn, Card, Chip, Ico, Ring } from "../kit";
import { fmtDayShort, fmtDuration, fmtHours, fmtTime, type Moment } from "../../core/study/dates";
import { canComplete, statusOf, type Conflict, type Stats } from "../../core/study/planner";
import type { OccStatus, Occurrence } from "../../core/study/types";

/** 45 → "45 min", 90 → "1.5 h": the short form the planner's totals use. */
export const fmtSpan = (min: number): string => (min < 60 ? `${Math.max(0, Math.round(min))} min` : fmtHours(min));

const STATUS_TEXT: Record<OccStatus, string> = { done: "Completed", active: "Studying now", upcoming: "Upcoming", missed: "Missed" };
const STATUS_TONE: Record<OccStatus, "ok" | "live" | "info" | "warn"> = { done: "ok", active: "live", upcoming: "info", missed: "warn" };
export const statusText = (s: OccStatus): string => STATUS_TEXT[s];
export const StatusChip = ({ status }: { status: OccStatus }) => <Chip tone={STATUS_TONE[status]}>{STATUS_TEXT[status]}</Chip>;

/** One study session on one day: tap the row for its details, tap the circle to tick it off (a session that hasn't started can't be ticked). */
export function SessionRow({ o, now, onOpen, onToggle, showDate = false }: { o: Occurrence; now: Moment; onOpen: () => void; onToggle: () => void; showDate?: boolean }) {
  const status = statusOf(o, now);
  const allowed = canComplete(o, now);
  return (
    <div className={`sp-row ${status === "done" ? "done" : ""} ${status === "active" ? "active" : ""}`} data-session={o.session.id} data-status={status}>
      <button className="sp-main" onClick={onOpen} aria-label={`${o.session.title}, ${fmtTime(o.start)} to ${fmtTime(o.end)}, ${STATUS_TEXT[status]}. Open details`}>
        <div className="sp-time"><b>{fmtTime(o.start)}</b><span>{fmtDuration(o.end - o.start)}</span></div>
        <div className="grow stack-s" style={{ gap: 4 }}>
          <div className="sp-title">{o.session.title}</div>
          <div className="small muted">{o.session.subject}{showDate ? ` · ${fmtDayShort(o.date)}` : ""}</div>
          <div className="row-s wrap"><StatusChip status={status} />{o.session.days.length > 0 && <Chip><Ico n={repeatOutline} /> Weekly</Chip>}</div>
        </div>
      </button>
      <button
        className={`sp-check ${o.done ? "on" : ""}`} disabled={!o.done && !allowed} aria-pressed={o.done}
        aria-label={o.done ? "Completed. Tap to mark as not completed" : allowed ? "Mark as completed" : "Can't be completed before it starts"}
        onClick={onToggle}
      ><Ico n={checkmark} /></button>
    </div>
  );
}

/** Planned / completed / remaining time and sessions. Every number comes from the sessions given; with nothing planned the ring shows "—", never an invented percentage. */
export function ProgressCard({ title, badge, stats }: { title: string; badge?: string; stats: Stats }) {
  const none = stats.plannedCount === 0;
  return (
    <Card><div className="stack" data-progress={none ? "none" : String(stats.percent)}>
      <div className="row between"><h3>{title}</h3>{badge && <Chip>{badge}</Chip>}</div>
      <div className="sp-progress">
        <Ring percent={stats.percent ?? 0} size={108} stroke={11} tone={stats.percent === 100 ? "ok" : "info"}>
          <div><b className="num" style={{ fontSize: 24 }}>{stats.percent === null ? "—" : `${stats.percent}%`}</b><div className="tiny muted">completed</div></div>
        </Ring>
        <div className="sp-stats">
          <div><b>{fmtSpan(stats.plannedMin)}</b><span>Planned</span></div>
          <div><b>{fmtSpan(stats.doneMin)}</b><span>Completed</span></div>
          <div><b>{fmtSpan(stats.remainingMin)}</b><span>Remaining</span></div>
          <div><b>{stats.doneCount}/{stats.plannedCount}</b><span>Sessions done</span></div>
        </div>
      </div>
      {none && <p className="small muted">Nothing is planned here yet, so there is no progress to show.</p>}
      {!none && stats.missedCount > 0 && <p className="small muted">{stats.missedCount} session{stats.missedCount === 1 ? "" : "s"} ended without being marked completed.</p>}
    </div></Card>
  );
}

/** Says which sessions a time slot overlaps and offers the nearest free slot. Overlaps are allowed — they just must never be a surprise. */
export function ConflictNotice({ conflicts, suggestion, onUse }: { conflicts: readonly Conflict[]; suggestion?: { start: number; end: number } | null; onUse?: () => void }) {
  if (conflicts.length === 0) return null;
  return (
    <div className="stack-s" data-conflicts={conflicts.length}>
      <Banner tone="warn">
        <Ico n={warningOutline} />
        <div>
          <div><b>This overlaps another study session.</b></div>
          {conflicts.map((c) => <div className="small" key={`${c.other.id}-${c.date}`}>“{c.other.title}” · {fmtDayShort(c.date)}, {fmtTime(c.start)} – {fmtTime(c.end)}</div>)}
          <div className="small" style={{ marginTop: 4 }}>You can still save it. Overlapping sessions keep Focus Mode on without a break.</div>
        </div>
      </Banner>
      {suggestion && onUse && <Btn kind="soft" className="small" onClick={onUse}>Use the free slot {fmtTime(suggestion.start)} – {fmtTime(suggestion.end)}</Btn>}
    </div>
  );
}
