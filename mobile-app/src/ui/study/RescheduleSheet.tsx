import { useEffect, useMemo, useRef, useState } from "react";
import { Banner, Btn, Field, Sheet } from "../kit";
import { fmtDayLong, fmtDuration, hmToMinutes, minutesToHm, type Moment } from "../../core/study/dates";
import { lengthOf, withDate, withEnd, withStart } from "../../core/study/form";
import { findConflicts, suggestFreeSlot, validateDraft, type NewSlot } from "../../core/study/planner";
import type { Occurrence, SessionDraft, StudySession } from "../../core/study/types";
import { ConflictNotice } from "./parts";

const hm = (m: number): string => (Number.isInteger(m) && m >= 0 && m <= 1439 ? minutesToHm(m) : "");
const parseHm = (v: string): number => hmToMinutes(v) ?? -1;

/** Moves one day of a session to another date and time. For a weekly session only that day moves; the rest of the series stays. */
export default function RescheduleSheet({ open, occurrence, sessions, now, onClose, onSave }: {
  open: boolean; occurrence: Occurrence | null; sessions: readonly StudySession[]; now: Moment; onClose: () => void;
  /** Returns null when it was moved, or the reason it could not be. */
  onSave: (slot: NewSlot) => string | null;
}) {
  const [slot, setSlot] = useState<SessionDraft | null>(null);
  const [failure, setFailure] = useState("");
  const start = useRef(occurrence); start.current = occurrence;
  useEffect(() => {
    const o = start.current;
    if (open && o) { setSlot({ title: o.session.title, subject: o.session.subject, notes: "", date: o.date, start: o.start, end: o.end, days: [], until: null }); setFailure(""); }
  }, [open]);

  const o = occurrence;
  const issues = useMemo(() => (slot ? validateDraft(slot) : []), [slot]);
  const problem = (f: string) => issues.find((i) => i.field === f)?.message;
  const series = !!o && o.session.days.length > 0;
  const unchanged = !!o && !!slot && slot.date === o.date && slot.start === o.start && slot.end === o.end;
  const conflicts = useMemo(() => {
    if (!o || !slot || issues.length) return [];
    return findConflicts(sessions, slot, series ? { ignoreOccurrence: { id: o.session.id, date: o.date } } : { ignoreId: o.session.id });
  }, [o, slot, issues, sessions, series]);
  const suggestion = useMemo(() => {
    if (!o || !slot || !conflicts.length) return null;
    const s = suggestFreeSlot(sessions, slot.date, lengthOf(slot), slot.start, series ? { ignoreOccurrence: { id: o.session.id, date: o.date } } : { ignoreId: o.session.id });
    return s && s.start !== slot.start ? s : null;
  }, [o, slot, conflicts, sessions, series]);

  if (!o || !slot) return <Sheet open={false} onClose={onClose} title="Reschedule">{null}</Sheet>;

  function save() {
    if (!slot || issues.length || unchanged) return;
    const why = onSave({ date: slot.date, start: slot.start, end: slot.end });
    if (why) setFailure(why);
  }
  return (
    <Sheet open={open} onClose={onClose} title="Reschedule">
      <div>
        <div className="strong">{o.session.title}</div>
        <p className="small muted">Now: {fmtDayLong(o.date)}</p>
      </div>
      {series && <Banner tone="info">Only this day moves. The rest of the weekly series stays exactly as it is.</Banner>}
      <Field label="New date" htmlFor="rs-date" error={problem("date")}>
        <input id="rs-date" className={`input ${problem("date") ? "err" : ""}`} type="date" min="1970-01-01" max="2199-12-31" value={slot.date} onChange={(e) => setSlot(withDate(slot, e.target.value))} />
      </Field>
      <div className="sp-two">
        <Field label="Starts" htmlFor="rs-start"><input id="rs-start" className={`input ${problem("time") ? "err" : ""}`} type="time" step={60} value={hm(slot.start)} onChange={(e) => { const m = parseHm(e.target.value); setSlot(m < 0 ? { ...slot, start: -1 } : withStart(slot, m)); }} /></Field>
        <Field label="Ends" htmlFor="rs-end"><input id="rs-end" className={`input ${problem("time") ? "err" : ""}`} type="time" step={60} value={hm(slot.end)} onChange={(e) => setSlot(withEnd(slot, parseHm(e.target.value)))} /></Field>
      </div>
      <div className="sp-dur" aria-live="polite"><span className="muted">Duration</span><span>{lengthOf(slot) > 0 && !problem("time") ? fmtDuration(lengthOf(slot)) : "—"}</span></div>
      {problem("time") && <p className="small" role="alert" style={{ color: "var(--c-bad)" }}>{problem("time")}</p>}
      {slot.date < now.ymd && !problem("date") && <p className="small muted">This date has already passed.</p>}
      <ConflictNotice conflicts={conflicts} suggestion={suggestion} onUse={suggestion ? () => setSlot({ ...slot, start: suggestion.start, end: suggestion.end }) : undefined} />
      {failure && <Banner tone="bad">{failure}</Banner>}
      <Btn block onClick={save} disabled={issues.length > 0 || unchanged} data-save>{conflicts.length ? "Move anyway" : "Move session"}</Btn>
      <Btn block kind="ghost" onClick={onClose}>Cancel</Btn>
    </Sheet>
  );
}
