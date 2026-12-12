import { useMemo, useState } from "react";
import { useIonRouter } from "@ionic/react";
import { addOutline, bookOutline, calendarOutline, chevronBack, chevronForward, shieldCheckmarkOutline, timeOutline } from "ionicons/icons";
import { Banner, Btn, Card, Chip, Chips, Empty, Head, Ico, Page, Seg, SkeletonCards, Stat, useConfirm, useNotify } from "../../ui/kit";
import { useStudy, type LoadIssue } from "../../state/study";
import { SessionRow, ProgressCard, fmtSpan } from "../../ui/study/parts";
import SessionSheet from "../../ui/study/SessionSheet";
import RescheduleSheet from "../../ui/study/RescheduleSheet";
import CalendarSheet from "../../ui/study/CalendarSheet";
import { DeleteSeriesSheet, DetailSheet } from "../../ui/study/DetailSheet";
import {
  WEEKDAYS_SHORT, addDays, diffDays, fmtDate, fmtDayLong, fmtDayShort, fmtDuration, fmtTime, fmtUntil, localeWeekStart, parts, weekDates, weekdayOf, type Ymd,
} from "../../core/study/dates";
import { firstOccurrenceDate } from "../../core/study/planner";
import {
  activeOccurrences, dayBars, defaultDraft, draftOf, occurrencesBetween, occurrencesOn, secondsUntilEnd, secondsUntilStart, statsFor, statusOf, type NewSlot, type Stats,
} from "../../core/study/planner";
import { LIMITS, type Occurrence, type SessionDraft } from "../../core/study/types";

type View = "day" | "week" | "upcoming";
type Filter = "all" | "pending" | "done";
interface Key { id: string; date: Ymd }
type FormState = { mode: "create"; initial: SessionDraft } | { mode: "edit"; id: string; initial: SessionDraft; series: boolean };

const dayLabel = (ymd: Ymd, today: Ymd): string => { const d = diffDays(today, ymd); return d === 0 ? "Today" : d === 1 ? "Tomorrow" : d === -1 ? "Yesterday" : fmtDayShort(ymd); };

/** What to tell the student when this account's saved data could not be read in full. null = all fine. */
function loadNotice(load: LoadIssue): { tone: "info" | "warn" | "bad"; text: string } | null {
  switch (load.study) {
    case "failed": return { tone: "bad", text: "Your saved study sessions couldn't be read from this phone's storage, so nothing is shown. Nothing was changed." };
    case "unreadable": return { tone: "warn", text: "Your saved study sessions were damaged and couldn't be read. A copy was kept on this phone, and the planner started empty." };
    case "newer": return { tone: "warn", text: "Your study sessions were saved by a newer version of the app, so this version can't read them. They were kept safe — update the app to see them." };
    case "repaired": return { tone: "info", text: `${load.droppedStudy} damaged ${load.droppedStudy === 1 ? "entry was" : "entries were"} skipped while reading your study sessions.` };
    default: return null;
  }
}

export default function StudyPlanner() {
  const router = useIonRouter();
  const notify = useNotify();
  const confirm = useConfirm();
  const study = useStudy();
  const { ready, sessions, now, focus, load, saveFailed } = study;
  const weekStart = useMemo(() => localeWeekStart(), []);

  const [view, setView] = useState<View>("day");
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<Ymd | null>(null);          // null = follow today (also after midnight)
  const [horizon, setHorizon] = useState(30);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [detail, setDetail] = useState<Key | null>(null);
  const [moving, setMoving] = useState<Key | null>(null);
  const [deleting, setDeleting] = useState<Key | null>(null);
  const selected = picked ?? now.ymd;

  // ---------------------------------------------------------------------------------------------------- what is shown
  const todayOcc = useMemo(() => occurrencesOn(sessions, now.ymd), [sessions, now.ymd]);
  const todayStats = useMemo(() => statsFor(todayOcc, now), [todayOcc, now]);
  const week = useMemo(() => weekDates(selected, weekStart), [selected, weekStart]);
  const weekOcc = useMemo(() => occurrencesBetween(sessions, week[0], week[6]), [sessions, week]);
  const weekStats = useMemo(() => statsFor(weekOcc, now), [weekOcc, now]);
  const dayOcc = useMemo(() => occurrencesOn(sessions, selected), [sessions, selected]);
  const dayStats = useMemo(() => statsFor(dayOcc, now), [dayOcc, now]);
  const bars = useMemo(() => dayBars(sessions, week), [sessions, week]);
  const upcoming = useMemo(
    () => occurrencesBetween(sessions, now.ymd, addDays(now.ymd, horizon)).filter((o) => { const s = statusOf(o, now); return s === "upcoming" || s === "active"; }),
    [sessions, now, horizon],
  );
  const running = useMemo(() => activeOccurrences(sessions, now)[0] ?? null, [sessions, now]);
  const hero = running ?? study.next;

  const scope = view === "week" ? weekOcc : dayOcc;
  const counts = { all: scope.length, pending: scope.filter((o) => !o.done).length, done: scope.filter((o) => o.done).length };
  const keep = (list: Occurrence[]) => (filter === "all" ? list : list.filter((o) => (filter === "done" ? o.done : !o.done)));

  const find = (k: Key | null): Occurrence | null => (k ? occurrencesOn(sessions, k.date).find((o) => o.session.id === k.id) ?? null : null);
  const detailOcc = find(detail), movingOcc = find(moving), deletingOcc = find(deleting);

  // ---------------------------------------------------------------------------------------------------- actions
  const openCreate = (date: Ymd) => setForm({ mode: "create", initial: defaultDraft(date < now.ymd ? now.ymd : date, now) });
  const openEdit = (o: Occurrence) => { setDetail(null); setForm({ mode: "edit", id: o.session.id, initial: draftOf(o.session), series: o.session.days.length > 0 }); };
  const open = (o: Occurrence) => setDetail({ id: o.session.id, date: o.date });

  function saveForm(draft: SessionDraft): string | null {
    if (!form) return "Nothing to save.";
    if (form.mode === "create") {
      const r = study.create(draft);
      if (!r.ok) return r.reason === "limit" ? `You've reached the limit of ${LIMITS.maxSessions} study sessions. Delete old ones to add more.` : r.reason === "invalid" ? "Check the highlighted fields." : "Sign in to save study sessions.";
      setPicked(firstOccurrenceDate(draft.date, draft.days));
      setForm(null); notify("Study session saved.", "ok");
      return null;
    }
    if (!study.update(form.id, draft)) return "Couldn't save the changes. Check the highlighted fields.";
    setForm(null); notify("Changes saved.", "ok");
    return null;
  }

  function toggle(o: Occurrence) {
    const want = !o.done;
    if (!study.setDone(o.session.id, o.date, want)) { notify(want ? "A session can be marked completed once it has started." : "Couldn't update the session.", "bad"); return; }
    notify(want ? "Marked as completed." : "Marked as not completed.", want ? "ok" : "info");
  }

  function saveMove(slot: NewSlot): string | null {
    if (!moving) return "Nothing to move.";
    if (!study.reschedule(moving.id, moving.date, slot)) return "Couldn't move the session. Check the date and time.";
    setMoving(null); setDetail(null); setPicked(slot.date); notify("Session rescheduled.", "ok");
    return null;
  }

  async function askDelete(o: Occurrence) {
    if (o.session.days.length > 0) { setDeleting({ id: o.session.id, date: o.date }); return; }
    const yes = await confirm({ title: "Delete this study session?", message: `“${o.session.title}” on ${fmtDayShort(o.date)}, ${fmtTime(o.start)} – ${fmtTime(o.end)} will be removed.`, ok: "Delete" });
    if (!yes) return;
    if (study.remove(o.session.id)) { setDetail(null); notify("Session deleted.", "info"); } else notify("Couldn't delete the session.", "bad");
  }
  function deleteDay() {
    const o = deletingOcc; if (!o) return;
    if (study.removeDay(o.session.id, o.date)) { setDeleting(null); setDetail(null); notify(`${fmtDayShort(o.date)} removed from the series.`, "info"); } else notify("Couldn't delete that day.", "bad");
  }
  async function deleteSeries() {
    const o = deletingOcc; if (!o) return;
    const yes = await confirm({ title: "Delete the whole weekly series?", message: `Every day of “${o.session.title}” will be removed, including days already completed.`, ok: "Delete series" });
    if (!yes) return;
    if (study.remove(o.session.id)) { setDeleting(null); setDetail(null); notify("Weekly session deleted.", "info"); } else notify("Couldn't delete the session.", "bad");
  }

  const step = (dir: -1 | 1) => setPicked(addDays(selected, dir * (view === "week" ? 7 : 1)));
  const atHome = view === "week" ? week.includes(now.ymd) : selected === now.ymd;

  // ---------------------------------------------------------------------------------------------------- pieces
  const rows = (list: Occurrence[], showDate = false) => (
    <Card className="flush"><div className="list">
      {list.map((o) => <SessionRow key={`${o.session.id}:${o.date}`} o={o} now={now} showDate={showDate} onOpen={() => open(o)} onToggle={() => toggle(o)} />)}
    </div></Card>
  );
  const grouped = (list: Occurrence[]) => {
    const days: Ymd[] = [...new Set(list.map((o) => o.date))];
    return days.map((d) => (
      <div className="stack" key={d}><Head title={`${dayLabel(d, now.ymd)}${diffDays(now.ymd, d) >= -1 && diffDays(now.ymd, d) <= 1 ? ` · ${fmtDayShort(d)}` : ""}`} />{rows(list.filter((o) => o.date === d))}</div>
    ));
  };

  const heroCard = () => {
    if (!hero) {
      return (
        <div className="hero sp-hero" data-hero="none">
          <h2>No study session planned</h2>
          <p className="muted">Create a study plan and it will show up here when it is time to study.</p>
        </div>
      );
    }
    const live = running !== null && hero.session.id === running.session.id && hero.date === running.date;
    const left = live ? secondsUntilEnd(hero, now) : secondsUntilStart(hero, now);
    const total = (hero.end - hero.start) * 60;
    const elapsed = Math.min(total, Math.max(0, now.sec - hero.start * 60));
    return (
      <div className="hero sp-hero" data-hero={live ? "active" : "next"}>
        <div className="row between">
          <Chip tone={live ? "live" : "info"}>{live ? "Studying now" : "Up next"}</Chip>
          <span className="small muted">{live ? `Ends ${fmtUntil(left)}` : `Starts ${fmtUntil(left)}`}</span>
        </div>
        <h2>{hero.session.title}</h2>
        <div className="sp-meta">
          <span><Ico n={bookOutline} />{hero.session.subject}</span>
          <span><Ico n={timeOutline} />{fmtTime(hero.start)} – {fmtTime(hero.end)} · {fmtDuration(hero.end - hero.start)}</span>
          {!live && hero.date !== now.ymd && <span><Ico n={calendarOutline} />{dayLabel(hero.date, now.ymd)}, {fmtDayShort(hero.date)}</span>}
        </div>
        {live && <div className="sp-track" role="progressbar" aria-label="Time passed in this session" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((elapsed / total) * 100)}><i style={{ width: `${(elapsed / total) * 100}%` }} /></div>}
        {live ? <Btn block onClick={() => toggle(hero)}>Mark completed</Btn> : null}
        <Btn block kind={live ? "ghost" : "primary"} onClick={() => open(hero)}>View details</Btn>
      </div>
    );
  };

  const focusStrip = () => {
    const tone = focus.tone === "ok" ? "ok" : focus.tone === "warn" ? "warn" : focus.tone === "info" ? "soft" : undefined;
    return (
      <Card tone={tone}><div className="row" data-focus={focus.level}>
        <Ico n={shieldCheckmarkOutline} className="strong" />
        <div className="grow"><div className="strong">{focus.title}</div>{focus.detail && <p className="small">{focus.detail}</p>}</div>
        <Btn kind="ghost" className="small" onClick={() => router.push("/settings", "forward")}>{focus.level === "off" ? "Turn on" : "Focus settings"}</Btn>
      </div></Card>
    );
  };

  const stats = (s: Stats) => (
    <div className="stack-s" data-stats>
      <div className="grid-3"><Stat label="Planned" value={fmtSpan(s.plannedMin)} /><Stat label="Completed" value={fmtSpan(s.doneMin)} tone="ok" /><Stat label="Remaining" value={fmtSpan(s.remainingMin)} tone="info" /></div>
      <div className="row-s"><div className="progress grow" aria-hidden="true"><i style={{ width: `${s.percent ?? 0}%` }} /></div><span className="small strong num">{s.percent === null ? "—" : `${s.percent}%`}</span></div>
      <p className="tiny muted">{s.doneCount} of {s.plannedCount} session{s.plannedCount === 1 ? "" : "s"} completed</p>
    </div>
  );

  const navigator = () => (
    <div className="stack-s">
      <div className="sp-nav">
        <button className="iconbtn" aria-label={view === "week" ? "Previous week" : "Previous day"} onClick={() => step(-1)}><Ico n={chevronBack} /></button>
        <button className="sp-date" aria-label={`${view === "week" ? "Week of " : ""}${fmtDayLong(selected)}. Open the calendar`} onClick={() => setCalendarOpen(true)} data-date={selected}>
          {view === "week"
            ? <><b>{fmtDayShort(week[0])} – {fmtDayShort(week[6])}</b><span>{week.includes(now.ymd) ? "This week" : `Week of ${fmtDate(week[0])}`}</span></>
            : <><b>{dayLabel(selected, now.ymd)}</b><span>{fmtDayLong(selected)}</span></>}
        </button>
        <button className="iconbtn" aria-label={view === "week" ? "Next week" : "Next day"} onClick={() => step(1)}><Ico n={chevronForward} /></button>
      </div>
      {!atHome && <Btn kind="soft" className="small" onClick={() => setPicked(null)}>{view === "week" ? "Back to this week" : "Back to today"}</Btn>}
    </div>
  );

  const filterChips = () => (
    <Chips<Filter> options={[{ id: "all", label: `All (${counts.all})` }, { id: "pending", label: `Pending (${counts.pending})` }, { id: "done", label: `Completed (${counts.done})` }]} value={filter} onChange={setFilter} />
  );

  const emptyFor = (what: "day" | "week") => {
    const nothing = scope.length === 0;
    if (nothing) {
      return what === "day"
        ? <Empty icon={calendarOutline} title="Nothing planned for this day" text="Add a study session and it will appear here." action={<Btn kind="soft" onClick={() => openCreate(selected)}>Add a session on this day</Btn>} />
        : <Empty icon={calendarOutline} title="Nothing planned this week" text="Plan your week by adding study sessions." action={<Btn kind="soft" onClick={() => openCreate(week.includes(now.ymd) ? now.ymd : week[0])}>Add a session</Btn>} />;
    }
    return filter === "done"
      ? <Empty icon={calendarOutline} title="Nothing completed yet" text="Sessions you mark as completed will be listed here." />
      : <Empty icon={calendarOutline} title="Everything is completed" text="There are no pending sessions here." />;
  };

  const dayView = () => {
    const list = keep(dayOcc);
    return (
      <div className="stack">
        {navigator()}
        {selected !== now.ymd && dayOcc.length > 0 && stats(dayStats)}
        {dayOcc.length > 0 && filterChips()}
        {list.length > 0 ? rows(list) : emptyFor("day")}
      </div>
    );
  };

  const weekView = () => {
    const list = keep(weekOcc);
    const maxPlanned = Math.max(1, ...bars.map((b) => b.plannedMin));
    return (
      <div className="stack">
        {navigator()}
        <div className="sp-week" role="group" aria-label="Days of this week">
          {week.map((ymd, i) => {
            const b = bars[i];
            return (
              <button key={ymd} className={`sp-day ${ymd === now.ymd ? "today" : ""} ${ymd === selected ? "on" : ""}`} data-day={ymd}
                aria-label={`${fmtDayLong(ymd)}: ${b.count} session${b.count === 1 ? "" : "s"}, ${fmtSpan(b.plannedMin)} planned, ${fmtSpan(b.doneMin)} completed. Open this day`}
                onClick={() => { setPicked(ymd); setView("day"); }}>
                <small>{WEEKDAYS_SHORT[weekdayOf(ymd)]}</small>
                <b>{parts(ymd).d}</b>
                <span className="sp-minibar" aria-hidden="true"><i className="plan" style={{ height: `${(b.plannedMin / maxPlanned) * 100}%` }} /><i className="done" style={{ height: `${(b.doneMin / maxPlanned) * 100}%` }} /></span>
                <em>{b.count ? fmtSpan(b.plannedMin) : "—"}</em>
              </button>
            );
          })}
        </div>
        {weekOcc.length > 0 && stats(weekStats)}
        {weekOcc.length > 0 && filterChips()}
        {list.length > 0 ? grouped(list) : emptyFor("week")}
      </div>
    );
  };

  const upcomingView = () => (
    <div className="stack">
      {upcoming.length > 0 ? grouped(upcoming) : <Empty icon={calendarOutline} title="No upcoming sessions" text={`Nothing is planned in the next ${horizon} days.`} action={<Btn kind="soft" onClick={() => openCreate(now.ymd)}>Create Study Plan</Btn>} />}
      {horizon < 180 && <Btn kind="ghost" block onClick={() => setHorizon(horizon + 30)}>Look further ahead</Btn>}
    </div>
  );

  const notice = loadNotice(load);

  return (
    <Page title="Study Planner" back="/home" right={<button className="iconbtn" aria-label="Open the calendar" onClick={() => setCalendarOpen(true)}><Ico n={calendarOutline} /></button>}>
      {!ready ? <SkeletonCards n={3} /> : (
        <>
          {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}
          {saveFailed && <Banner tone="bad">This phone couldn't save your latest change (its storage may be full). Your plan is shown here, but it may be lost when the app closes.</Banner>}
          {sessions.length > 0 && <Btn block icon={addOutline} onClick={() => openCreate(selected)} data-create>Create Study Plan</Btn>}
          {sessions.length === 0 ? (
            <div className="stack">
              <Empty icon={bookOutline} title="Plan your first study session" text="Set a time, a subject and an optional weekly repeat. With Focus Mode on, your distracting apps are blocked while you study." action={<Btn icon={addOutline} onClick={() => openCreate(now.ymd)} data-create>Create Study Plan</Btn>} />
              {focusStrip()}
            </div>
          ) : (
            <div className="cols">
              <div className="stack">
                {heroCard()}
                <ProgressCard title="Today's progress" badge={fmtDayShort(now.ymd)} stats={todayStats} />
                {focusStrip()}
              </div>
              <div className="stack">
                <Seg<View> options={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "upcoming", label: "Upcoming" }]} value={view} onChange={(v) => { setView(v); setFilter("all"); }} />
                {view === "day" ? dayView() : view === "week" ? weekView() : upcomingView()}
              </div>
            </div>
          )}
          <p className="tiny muted center">Times follow your phone's clock and time zone. Study sessions are saved on this phone only — they are not synced to the website or to other devices.</p>
        </>
      )}

      <SessionSheet
        open={!!form} mode={form?.mode ?? "create"} initial={form?.initial ?? defaultDraft(now.ymd, now)} editingId={form?.mode === "edit" ? form.id : undefined} isSeries={form?.mode === "edit" && form.series}
        sessions={sessions} now={now} weekStart={weekStart} onClose={() => setForm(null)} onSave={saveForm}
      />
      <DetailSheet
        open={!!detailOcc} occurrence={detailOcc} now={now} onClose={() => setDetail(null)}
        onToggle={() => detailOcc && toggle(detailOcc)} onEdit={() => detailOcc && openEdit(detailOcc)}
        onReschedule={() => detailOcc && setMoving({ id: detailOcc.session.id, date: detailOcc.date })} onDelete={() => detailOcc && void askDelete(detailOcc)}
      />
      <RescheduleSheet open={!!movingOcc} occurrence={movingOcc} sessions={sessions} now={now} onClose={() => setMoving(null)} onSave={saveMove} />
      <DeleteSeriesSheet open={!!deletingOcc} occurrence={deletingOcc} onClose={() => setDeleting(null)} onOne={deleteDay} onAll={() => void deleteSeries()} />
      <CalendarSheet
        open={calendarOpen} value={selected} today={now.ymd} weekStart={weekStart} sessions={sessions}
        onClose={() => setCalendarOpen(false)} onPick={(d) => { setPicked(d === now.ymd ? null : d); setCalendarOpen(false); if (view === "upcoming") setView("day"); }}
      />
    </Page>
  );
}
