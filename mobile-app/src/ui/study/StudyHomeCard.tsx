import { useMemo } from "react";
import { useIonRouter } from "@ionic/react";
import { bookOutline, chevronForward } from "ionicons/icons";
import { Card, Chip, Ico } from "../kit";
import { useStudy } from "../../state/study";
import { activeOccurrences, occurrencesOn, statsFor } from "../../core/study/planner";
import { diffDays, fmtDayShort, fmtTime } from "../../core/study/dates";

/** Home → Study Planner: today at a glance, and the way in to the planner. Everything shown comes from the student's own sessions. */
export default function StudyHomeCard() {
  const router = useIonRouter();
  const { ready, sessions, now, next, focus } = useStudy();
  const today = useMemo(() => occurrencesOn(sessions, now.ymd), [sessions, now.ymd]);
  const stats = useMemo(() => statsFor(today, now), [today, now]);
  const running = useMemo(() => activeOccurrences(sessions, now)[0] ?? null, [sessions, now]);
  if (!ready) return null;

  let title: string, text: string;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (sessions.length === 0) {
    title = "Plan your study time";
    text = "Create a study plan — and block distracting apps while you study.";
  } else if (running) {
    title = `Studying now: ${running.session.title}`;
    text = `Ends at ${fmtTime(running.end)} · ${stats.doneCount} of ${plural(stats.plannedCount, "session")} done today`;
  } else if (stats.plannedCount > 0) {
    title = `${stats.doneCount} of ${plural(stats.plannedCount, "session")} done today`;
    text = next && next.date === now.ymd ? `Next: ${next.session.title} at ${fmtTime(next.start)}`
      : stats.pendingCount === 0 ? "Everything planned for today is completed."
      : `${plural(stats.pendingCount, "session")} not marked completed.`;
  } else {
    title = "Nothing planned today";
    const d = next ? diffDays(now.ymd, next.date) : 0;
    text = next ? `Next: ${next.session.title}, ${d === 1 ? "tomorrow" : fmtDayShort(next.date)} at ${fmtTime(next.start)}` : "Plan your next study session.";
  }

  return (
    <Card onClick={() => router.push("/study", "forward")}>
      <div className="stack-s" data-study-home>
        <div className="row">
          <div className="secico"><Ico n={bookOutline} /></div>
          <div className="grow">
            <div className="row-s wrap"><span className="strong">Study Planner</span>{running ? <Chip tone="live">Studying now</Chip> : focus.level === "active" ? <Chip tone="live">Focus on</Chip> : null}</div>
            <p className="small" style={{ overflowWrap: "anywhere" }}>{title}</p>
            <p className="small muted" style={{ overflowWrap: "anywhere" }}>{text}</p>
          </div>
          <Ico n={chevronForward} className="chev" />
        </div>
        {stats.plannedCount > 0 && <div className="progress" role="progressbar" aria-label="Today's study progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={stats.percent ?? 0}><i style={{ width: `${stats.percent ?? 0}%` }} /></div>}
      </div>
    </Card>
  );
}
