import { createOutline, repeatOutline, swapHorizontalOutline, trashOutline } from "ionicons/icons";
import { Btn, Chip, Ico, Sheet } from "../kit";
import { fmtDayLong, fmtDayShort, fmtDuration, fmtTime, type Moment } from "../../core/study/dates";
import { describeRepeat } from "../../core/study/form";
import { canComplete, statusOf } from "../../core/study/planner";
import type { Occurrence } from "../../core/study/types";
import { StatusChip } from "./parts";

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="row between" style={{ alignItems: "flex-start" }}><span className="muted">{label}</span><b style={{ textAlign: "right", overflowWrap: "anywhere" }}>{children}</b></div>;

/** One session on one day, with everything that can be done to it. */
export function DetailSheet({ open, occurrence: o, now, onClose, onToggle, onEdit, onReschedule, onDelete }: {
  open: boolean; occurrence: Occurrence | null; now: Moment; onClose: () => void; onToggle: () => void; onEdit: () => void; onReschedule: () => void; onDelete: () => void;
}) {
  if (!o) return <Sheet open={false} onClose={onClose} title="Study session">{null}</Sheet>;
  const allowed = canComplete(o, now);
  return (
    <Sheet open={open} onClose={onClose} title="Study session">
      <div className="stack-s">
        <div className="row-s wrap"><StatusChip status={statusOf(o, now)} />{o.session.days.length > 0 && <Chip><Ico n={repeatOutline} /> Weekly</Chip>}</div>
        <h2 style={{ overflowWrap: "anywhere" }}>{o.session.title}</h2>
      </div>
      <div className="stack-s small" data-detail>
        <Line label="Subject">{o.session.subject}</Line>
        <Line label="Date">{fmtDayLong(o.date)}</Line>
        <Line label="Time">{fmtTime(o.start)} – {fmtTime(o.end)}</Line>
        <Line label="Duration">{fmtDuration(o.end - o.start)}</Line>
        <Line label="Repeat">{describeRepeat(o.session.days, o.session.until)}</Line>
      </div>
      {o.session.notes && <div><div className="small muted">Notes</div><p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{o.session.notes}</p></div>}
      <Btn block kind={o.done ? "ghost" : "primary"} disabled={!o.done && !allowed} onClick={onToggle} data-toggle>{o.done ? "Mark as not completed" : "Mark as completed"}</Btn>
      {!o.done && !allowed && <p className="small muted center">You can mark a session completed once it has started.</p>}
      <div className="sp-actions">
        <Btn kind="ghost" icon={createOutline} onClick={onEdit}>Edit</Btn>
        <Btn kind="ghost" icon={swapHorizontalOutline} onClick={onReschedule}>Reschedule</Btn>
        <Btn kind="dangerghost" icon={trashOutline} onClick={onDelete}>Delete</Btn>
      </div>
      {o.session.days.length > 0 && <p className="tiny muted center">Edit changes every day of this weekly session. Reschedule and Delete can act on just {fmtDayShort(o.date)}.</p>}
    </Sheet>
  );
}

/** Deleting a weekly session: one day, or the whole series. */
export function DeleteSeriesSheet({ open, occurrence: o, onClose, onOne, onAll }: { open: boolean; occurrence: Occurrence | null; onClose: () => void; onOne: () => void; onAll: () => void }) {
  if (!o) return <Sheet open={false} onClose={onClose} title="Delete weekly session">{null}</Sheet>;
  return (
    <Sheet open={open} onClose={onClose} title="Delete weekly session">
      <p>“{o.session.title}” repeats every week. What do you want to delete?</p>
      <Btn kind="dangerghost" block onClick={onOne} data-delete-one>Only {fmtDayShort(o.date)}</Btn>
      <Btn kind="danger" block onClick={onAll} data-delete-all>The whole weekly series</Btn>
      <Btn kind="ghost" block onClick={onClose}>Cancel</Btn>
    </Sheet>
  );
}
