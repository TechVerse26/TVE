import { Btn, Sheet } from "../kit";

/**
 * The prominent, in-app disclosure shown BEFORE the person is sent to Android's special-access pages ("Usage access", "Display over other
 * apps"). It names what is accessed and why, says what is NOT done, stands alone (nothing else on this screen), and only an explicit "Agree"
 * button continues. "Not now" or closing it opens nothing.
 */
export default function FocusDisclosure({ open, onAgree, onClose }: { open: boolean; onAgree: () => void; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Allow Focus Mode">
      <div className="fd-box" role="note" data-disclosure>
        <p><b>Tech Verse Exam will use Android's “Usage access” and “Display over other apps” permissions only for detecting which of the apps you selected is in the foreground and for enforcing Focus Mode.</b></p>
      </div>
      <h3>What it does</h3>
      <ul className="fd-list">
        <li>While a study session is running and your screen is on, it checks which app you opened. If it is one of the apps you chose, it shows the “Time to Focus!” screen in front of it.</li>
        <li>To do that it sees only the name (package ID) of the app that is in front.</li>
      </ul>
      <h3>What it never does</h3>
      <ul className="fd-list">
        <li>It does not read what is on any screen — not messages, passwords or anything you type.</li>
        <li>It does not collect, keep or send information from other apps, and it does not keep a history of the apps you use. The apps you chose and your study plan stay on this phone.</li>
      </ul>
      <h3>Good to know</h3>
      <ul className="fd-list">
        <li>While Focus Mode is working, Android shows a small “Focus Mode is on” notice.</li>
        <li>On the next screen, find “Tech Verse Exam” and turn the switch on. Then come back and turn on the other one. You can turn each switch off again at any time in Android's settings, and then nothing is blocked.</li>
      </ul>
      <Btn block onClick={onAgree} data-agree>Agree and open Android settings</Btn>
      <Btn block kind="ghost" onClick={onClose}>Not now</Btn>
    </Sheet>
  );
}
