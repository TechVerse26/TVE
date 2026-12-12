import { Btn, Sheet } from "../kit";

/**
 * The prominent, in-app disclosure that must come BEFORE the person is sent to Android's Accessibility settings (Google Play's policy for
 * apps that use the AccessibilityService API for something other than assistive technology). It names what is accessed and why, says what
 * is NOT done, stands alone (nothing else on this screen), and only an explicit "Agree" button continues. "Not now" or closing it opens nothing.
 */
export default function FocusDisclosure({ open, onAgree, onClose }: { open: boolean; onAgree: () => void; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Allow Focus Mode">
      <div className="fd-box" role="note" data-disclosure>
        <p><b>Tech Verse Exam will use Android's Accessibility service only for detecting which of the apps you selected is in the foreground and for enforcing Focus Mode.</b></p>
      </div>
      <h3>What it does</h3>
      <ul className="fd-list">
        <li>While a study session is running, it notices when one of the apps you chose comes to the front, and shows the “Time to Focus!” screen instead.</li>
        <li>To do that it sees only the name (package ID) of the app that is in front.</li>
      </ul>
      <h3>What it never does</h3>
      <ul className="fd-list">
        <li>It does not read what is on any screen — not messages, passwords or anything you type.</li>
        <li>It does not collect, keep or send information from other apps. The apps you chose and your study plan stay on this phone.</li>
      </ul>
      <h3>Good to know</h3>
      <ul className="fd-list">
        <li>Android shows its own standard warning for every Accessibility service. Focus Mode is set up so that it cannot retrieve what is on the screen.</li>
        <li>On the next screen, find “Tech Verse Focus Mode”, open it and turn it on. You can turn it off again at any time in Android Settings → Accessibility, and then nothing is blocked.</li>
      </ul>
      <Btn block onClick={onAgree} data-agree>Agree and open Accessibility settings</Btn>
      <Btn block kind="ghost" onClick={onClose}>Not now</Btn>
    </Sheet>
  );
}
