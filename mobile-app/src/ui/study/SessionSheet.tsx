import { useEffect, useMemo, useRef, useState } from "react";
import { Banner, Btn, Field, Sheet, Switch } from "../kit";
import { WEEKDAYS_LONG, WEEKDAY_INITIALS, fmtDuration, hmToMinutes, minutesToHm, weekdayOrder, type Moment } from "../../core/study/dates";
import { describeRepeat, lengthOf, toggleDay, withDate, withDuration, withEnd, withRepeat, withStart } from "../../core/study/form";
import { QUICK_DURATIONS, findConflicts, recentSubjects, sanitizeDraft, suggestFreeSlot, validateDraft, type DraftIssue } from "../../core/study/planner";
import { LIMITS, type SessionDraft, type StudySession } from "../../core/study/types";
import { ConflictNotice } from "./parts";

const hm = (m: number): string => (Number.isInteger(m) && m >= 0 && m <= 1439 ? minutesToHm(m) : "");
const parseHm = (v: string): number => hmToMinutes(v) ?? -1;      // -1 = cleared / not a time: the validator reports it

export interface SessionSheetProps {
  open: boolean;
  mode: "create" | "edit";
  initial: SessionDraft;
  /** The session being edited (it is not counted as overlapping itself). */
  editingId?: string;
  /** Editing a weekly session changes every day of it. */
  isSeries?: boolean;
  sessions: readonly StudySession[];
  now: Moment;
  weekStart: number;
  onClose: () => void;
  /** Saves the session. Returns null when it was saved, or the reason it could not be. */
  onSave: (draft: SessionDraft) => string | null;
}

/** Create Study Plan / Edit study session. Everything the person types is checked as they type; nothing invalid can be saved. */
export default function SessionSheet(p: SessionSheetProps) {
  const [draft, setDraft] = useState<SessionDraft>(p.initial);
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState("");
  const initial = useRef(p.initial); initial.current = p.initial;
  const titleRef = useRef<HTMLInputElement>(null), subjectRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (p.open) { setDraft(initial.current); setSubmitted(false); setFailure(""); } }, [p.open]);

  const clean = useMemo(() => sanitizeDraft(draft), [draft]);
  const issues = useMemo(() => validateDraft(draft), [draft]);
  const problem = (f: DraftIssue["field"]) => issues.find((i) => i.field === f)?.message;
  const valid = issues.length === 0;
  const conflicts = useMemo(() => (valid ? findConflicts(p.sessions, clean, { ignoreId: p.editingId }) : []), [valid, p.sessions, clean, p.editingId]);
  const suggestion = useMemo(() => {
    if (!conflicts.length) return null;
    const s = suggestFreeSlot(p.sessions, clean.date, lengthOf(clean), clean.start, { ignoreId: p.editingId });
    return s && s.start !== clean.start ? s : null;
  }, [conflicts, p.sessions, clean, p.editingId]);
  const subjects = useMemo(() => recentSubjects(p.sessions), [p.sessions]);
  const length = lengthOf(clean);

  function save() {
    setSubmitted(true);
    if (!valid) { (problem("title") ? titleRef : problem("subject") ? subjectRef : null)?.current?.focus(); return; }
    const why = p.onSave(clean);
    if (why) setFailure(why);
  }

  return (
    <Sheet open={p.open} onClose={p.onClose} title={p.mode === "create" ? "Create Study Plan" : "Edit study session"}>
      {p.isSeries && <Banner tone="info">This is a weekly session, so your changes apply to every day of it. To move just one day, use Reschedule instead.</Banner>}

      <Field label="Study title" htmlFor="sp-title" error={submitted ? problem("title") : undefined}>
        <input id="sp-title" ref={titleRef} className={`input ${submitted && problem("title") ? "err" : ""}`} value={draft.title} maxLength={LIMITS.title} autoComplete="off" placeholder="e.g. Chapter 5 practice problems" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      </Field>

      <Field label="Subject or topic" htmlFor="sp-subject" error={submitted ? problem("subject") : undefined}>
        <input id="sp-subject" ref={subjectRef} className={`input ${submitted && problem("subject") ? "err" : ""}`} value={draft.subject} maxLength={LIMITS.subject} autoComplete="off" placeholder="e.g. Mathematics" onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
      </Field>
      {subjects.length > 0 && (
        <div className="sp-quick" role="group" aria-label="Subjects you used before">
          {subjects.map((s) => <button type="button" key={s} className={draft.subject.trim().toLowerCase() === s.toLowerCase() ? "on" : ""} onClick={() => setDraft({ ...draft, subject: s })}>{s}</button>)}
        </div>
      )}

      <Field label="Date" htmlFor="sp-date" error={problem("date")}>
        <input id="sp-date" className={`input ${problem("date") ? "err" : ""}`} type="date" min="1970-01-01" max="2199-12-31" value={draft.date} onChange={(e) => setDraft(withDate(draft, e.target.value))} />
      </Field>
      {draft.date && draft.date < p.now.ymd && !problem("date") && <p className="small muted">This date has already passed, so the session will show as missed unless you mark it completed.</p>}

      <div className="sp-two">
        <Field label="Starts" htmlFor="sp-start"><input id="sp-start" className={`input ${problem("time") ? "err" : ""}`} type="time" step={60} value={hm(draft.start)} onChange={(e) => { const m = parseHm(e.target.value); setDraft(m < 0 ? { ...draft, start: -1 } : withStart(draft, m)); }} /></Field>
        <Field label="Ends" htmlFor="sp-end"><input id="sp-end" className={`input ${problem("time") ? "err" : ""}`} type="time" step={60} value={hm(draft.end)} onChange={(e) => setDraft(withEnd(draft, parseHm(e.target.value)))} /></Field>
      </div>
      <div className="sp-dur" aria-live="polite"><span className="muted">Duration</span><span data-duration>{length > 0 && !problem("time") ? fmtDuration(length) : "—"}</span></div>
      {problem("time") && <p className="errtext small" role="alert" style={{ color: "var(--c-bad)" }}>{problem("time")}</p>}
      <div className="sp-quick" role="group" aria-label="Quick durations">
        {QUICK_DURATIONS.map((d) => <button type="button" key={d} className={length === d ? "on" : ""} onClick={() => setDraft(withDuration(draft, d))}>{fmtDuration(d)}</button>)}
      </div>

      <hr className="divider" />
      <div className="fm-rowline">
        <div className="grow"><div className="strong" id="sp-repeat-label">Repeat weekly</div><p className="small muted">Study on the same days every week.</p></div>
        <Switch checked={draft.days.length > 0} onChange={(on) => setDraft(withRepeat(draft, on))} label="Repeat weekly" />
      </div>
      {draft.days.length > 0 && (
        <>
          <div className="sp-days" role="group" aria-label="Repeat on these days">
            {weekdayOrder(p.weekStart).map((w) => (
              <button type="button" key={w} className={draft.days.includes(w) ? "on" : ""} aria-pressed={draft.days.includes(w)} aria-label={WEEKDAYS_LONG[w]} onClick={() => setDraft(toggleDay(draft, w))}>{WEEKDAY_INITIALS[w]}</button>
            ))}
          </div>
          <Field label="Repeat until (optional)" htmlFor="sp-until" error={problem("until")} hint="Leave empty to repeat with no end date.">
            <input id="sp-until" className={`input ${problem("until") ? "err" : ""}`} type="date" min={draft.date || undefined} max="2199-12-31" value={draft.until ?? ""} onChange={(e) => setDraft({ ...draft, until: e.target.value || null })} />
          </Field>
          {draft.until && <button type="button" className="link" style={{ alignSelf: "flex-start" }} onClick={() => setDraft({ ...draft, until: null })}>Clear end date</button>}
          <p className="small muted" data-repeat>{describeRepeat(draft.days, draft.until)}</p>
        </>
      )}
      <hr className="divider" />

      <Field label="Notes (optional)" htmlFor="sp-notes" hint={`${draft.notes.length}/${LIMITS.notes}`}>
        <textarea id="sp-notes" className="textarea" value={draft.notes} maxLength={LIMITS.notes} placeholder="Chapters, goals, links…" onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
      </Field>

      <ConflictNotice conflicts={conflicts} suggestion={suggestion} onUse={suggestion ? () => setDraft({ ...draft, start: suggestion.start, end: suggestion.end }) : undefined} />
      {failure && <Banner tone="bad">{failure}</Banner>}
      <Btn block onClick={save} data-save>{conflicts.length ? "Save anyway" : p.mode === "create" ? "Save study plan" : "Save changes"}</Btn>
      <Btn block kind="ghost" onClick={p.onClose}>Cancel</Btn>
    </Sheet>
  );
}
