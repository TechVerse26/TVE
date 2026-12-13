"""Study Planner + Focus Mode, driven in a real Chromium against the REAL app code.

Stand-ins (see build.mjs): the native FocusMode plugin is a scripted fake (window.__FOCUS__, its state is kept across reloads the way Android keeps
the blocker's plan), the clock is Playwright's fake clock (a Wednesday evening in Dhaka, moved forward by the tests), and Firebase is the website's
in-memory double. This proves the app's screens, its rules and its hand-over of the plan to the blocker.
It does NOT prove the Android blocker (usage access + a window over other apps): whether another app really gets blocked can only be shown on a phone or an emulator
(see docs/STUDY-FOCUS.md for the on-device checklist).

E2E_PART=<name> runs one part only: home, create, views, change, focus, timeline, active, safety, layout."""
import json, os, re
from datetime import datetime, timezone

NOW_AT = datetime(2026, 12, 9, 13, 30, tzinfo=timezone.utc)             # Wed 9 Dec 2026, 19:30 in Dhaka (UTC+6). Playwright wants a datetime: a bare number is read as SECONDS.
NOW = int(NOW_AT.timestamp() * 1000)
TODAY, TOMORROW = "2026-12-09", "2026-12-10"
MIN = 60_000
WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
FB, IG, WA = "com.facebook.katana", "com.instagram.android", "com.whatsapp"
NEVER_LISTED = ["com.android.settings", "com.android.dialer", "com.techverse.exam", "com.example.keyboard"]   # system-critical, this app itself, the phone's own keyboard


def run(browser, h):
    BASE, SEED, user, check = h["BASE"], h["SEED"], h["user"], h["check"]
    shots = os.environ.get("E2E_SHOTS")
    only = os.environ.get("E2E_PART", "")
    U1, U2 = ("u1", "s@x.com", "Rahim Uddin"), ("a1", "a@x.com", "Admin Anika")
    USERS = {w[0]: user(*w) for w in (U1, U2)}
    parts = {}

    def part(name):
        def deco(fn): parts[name] = fn; return fn
        return deco

    # ------------------------------------------------------------------------------------------------ helpers
    def open_app(who="u1", native=True, focus=None, now=NOW_AT, tz="Asia/Dhaka", width=390, height=820, dark=False, local=None, state=None):
        """A phone: a signed-in student (who="" = signed out), the Android shell on/off, the blocker plugin present (focus = {...} = its initial state)."""
        ctx = browser.new_context(viewport={"width": width, "height": height}, timezone_id=tz, locale="en-US", color_scheme="dark" if dark else "light", storage_state=state)
        focus_js = f"window.__FOCUS__ = JSON.parse(localStorage.getItem('__focus_native') || 'null') || {json.dumps(focus)};" if focus is not None else ""
        seeds = "".join(f"localStorage.setItem({json.dumps(k)}, {json.dumps(v)});" for k, v in (local or {}).items())
        ctx.add_init_script(f"""
          window.__NATIVE__ = {str(native).lower()};
          document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('e2e-overlay'));
          if (!localStorage.getItem('__seeded')) {{ {seeds} localStorage.setItem('__seeded', '1'); }}
          {focus_js}
          (() => {{
            const USERS = {json.dumps(USERS)};
            let who = localStorage.getItem('__who');
            if (who === null) {{ who = {json.dumps(who)}; localStorage.setItem('__who', who); }}
            const u = who ? USERS[who] : null;
            if (u) u.getIdToken = async () => 'tok';
            window.__MOCK__ = {{ seed: {json.dumps(SEED)}, user: u || null }};
          }})();""")
        page = ctx.new_page(); errs = []
        page.on("pageerror", lambda e: errs.append(str(e)[:300]))
        page.on("console", lambda m: errs.append(m.text[:300]) if m.type == "error" and "favicon" not in m.text else None)
        page.clock.install(time=now)
        return ctx, page, errs

    def shot(page, name):
        if shots:
            if page.locator(".appsplash").count(): page.wait_for_selector(".appsplash", state="detached", timeout=8000)
            os.makedirs(shots, exist_ok=True); page.screenshot(path=os.path.join(shots, name + ".png"))

    study_key = lambda uid: f"tve:study:v1:{uid}"
    focus_key = lambda uid: f"tve:focus:v1:{uid}"
    def stored(page, key):
        raw = page.evaluate("(k) => localStorage.getItem(k)", key)
        try: return json.loads(raw) if raw else None
        except Exception: return None
    def sessions_of(page, uid="u1"):
        d = stored(page, study_key(uid)); return d.get("sessions", []) if isinstance(d, dict) else []
    def prefs_of(page, uid="u1"): return stored(page, focus_key(uid)) or {}
    def apps_of(page, uid="u1"): return sorted(a["p"] for a in prefs_of(page, uid).get("apps", []))
    def toasts(page): return page.evaluate("window.__TOASTS__ || []")
    def alerts(page): return page.evaluate("window.__ALERTS__ || []")
    def native(page, key=None):
        s = page.evaluate("window.__FOCUS__"); return s if key is None else s[key]
    def set_native(page, **kw): page.evaluate("(kw) => { Object.assign(window.__FOCUS__, kw); window.__FOCUS_SAVE__(); }", kw)
    def plan(page):
        t = native(page, "plan"); return json.loads(t) if t else None
    def would_block(page, pkg): return page.evaluate("(p) => window.__FOCUS_WOULD_BLOCK__(p)", pkg)
    def settle(page, ms=350): page.wait_for_timeout(ms)
    def advance(page, minutes, ms=500): page.clock.fast_forward(int(minutes * MIN)); settle(page, ms)
    def goto(page, path, wait): page.goto(BASE + path); page.wait_for_selector(wait, timeout=10000)
    def nav(page, path, wait):                     # in-app navigation: keeps the (advanced) fake clock, unlike a reload
        page.evaluate("(p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path); page.wait_for_selector(wait, timeout=10000)
    def dialog(page): return page.locator("[role=dialog]").last          # the topmost sheet (a sheet can open over another one)
    def level(page): return page.locator("[data-focus-level]").first.get_attribute("data-focus-level")
    def resume(page): page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: true })"); settle(page, 300)
    def native_changed(page): page.evaluate("window.__FOCUS_EMIT__()"); settle(page, 300)
    def clean(errs): return [e for e in errs if "favicon" not in e]
    def seg(page, name): page.get_by_role("tab", name=name, exact=True).click(); settle(page, 150)

    def add_session(page, title, subject, start, end, date=None, weekly=None, until=None):
        """Create Study Plan through the real form. weekly = weekday names to repeat on. Returns None when it was saved, otherwise the sheet's text."""
        page.locator("[data-create]").first.click()
        d = dialog(page); d.wait_for()
        d.locator("#sp-title").fill(title); d.locator("#sp-subject").fill(subject)
        if date: d.locator("#sp-date").fill(date)
        d.locator("#sp-start").fill(start); d.locator("#sp-end").fill(end)
        if weekly:
            d.locator("button[role=switch][aria-label='Repeat weekly']").click()
            btn = {n: d.locator(f".sp-days button[aria-label='{n}']") for n in WEEKDAYS}
            for n in weekly:                                      # first switch the wanted days on …
                if btn[n].get_attribute("aria-pressed") != "true": btn[n].click()
            for n in WEEKDAYS:                                    # … then the day the form picked by itself off (the set is never empty)
                if n not in weekly and btn[n].get_attribute("aria-pressed") == "true": btn[n].click()
            if until: d.locator("#sp-until").fill(until)
        d.locator("[data-save]").click()
        try: page.wait_for_selector("[role=dialog]", state="detached", timeout=3000)
        except Exception: return d.inner_text()
        settle(page, 150)
        return None

    def basic(who="u1", focus=None, **kw):
        """A student with three sessions: Algebra 20:00–21:00 and Chemistry 20:30–21:30 today (they overlap), Physics 18:00–19:00 every Mon/Wed/Fri until 31 Dec."""
        ctx, page, errs = open_app(who, focus={} if focus is None else focus, **kw)
        goto(page, "/study", "[data-create]")
        for args, kwargs in ((("Algebra practice", "Mathematics", "20:00", "21:00"), {}), (("Chemistry notes", "Chemistry", "20:30", "21:30"), {}),
                             (("Physics revision", "Physics", "18:00", "19:00"), dict(weekly=["Monday", "Wednesday", "Friday"], until="2026-12-31"))):
            why = add_session(page, *args, **kwargs)
            assert why is None, f"could not create {args[0]}: {why}"
        return ctx, page, errs

    def go_to(page, ymd):
        """Opens the Day view of a date, by way of the week strip (and its previous / next week buttons)."""
        if page.locator(".sp-week").count() == 0: seg(page, "Week")
        for _ in range(12):
            if page.locator(f".sp-day[data-day='{ymd}']").count():
                page.locator(f".sp-day[data-day='{ymd}']").click(); settle(page, 150); return
            first = page.locator(".sp-day").first.get_attribute("data-day")
            page.get_by_role("button", name="Next week" if ymd > first else "Previous week").click(); settle(page, 100)
        raise AssertionError("date not reachable: " + ymd)

    def open_row(page, title):
        page.locator(f".sp-row:has-text('{title}') .sp-main").first.click(); dialog(page).wait_for()

    def pick_apps(page, packages, done=True):
        d = dialog(page)
        for p in packages: d.locator(f"[data-pkg='{p}']").click()
        if done: d.locator("[data-done]").click(); page.wait_for_selector("[role=dialog]", state="detached"); settle(page, 300)

    def master(page): return page.locator("[data-focus-card] button[role=switch][aria-label='Focus Mode']")
    def auto_switch(page): return page.locator("[data-focus-card] button[role=switch][aria-label='Automatic Study Schedule Integration']")

    def enable_focus(page, apps=(FB, IG)):
        """Settings → Focus Mode on → pick apps → Done (the first-time flow)."""
        nav(page, "/settings", "[data-focus-card]")
        master(page).click(); dialog(page).wait_for(); page.wait_for_selector(".fa-row")
        pick_apps(page, list(apps))

    # ================================================================================================ 1 · HOME CARD + EMPTY PLANNER
    @part("home")
    def home():
        ctx, page, errs = open_app("u1", focus={})
        t0 = page.evaluate("Date.now()"); page.wait_for_timeout(1200); t1 = page.evaluate("Date.now()")
        check("Clock · the fake clock keeps ticking by itself (so the app's timers behave) and starts at the chosen evening", 900 <= t1 - t0 <= 2500 and abs(t0 - NOW) < 15000, f"{t0 - NOW} {t1 - t0}")
        goto(page, "/home", "[data-study-home]")
        ht = page.locator("[data-study-home]").inner_text()
        check("Home 1 · a Study Planner card sits on the student's Home screen and invites the first plan", "Study Planner" in ht and "Plan your study time" in ht, ht)
        labels = page.locator("nav.bottombar button").all_inner_texts()
        shot(page, "study-01-home-empty")
        page.locator("[data-study-home]").click(); page.wait_for_selector("text=Plan your first study session", timeout=8000)
        check("Home 2 · tapping the card opens the Study Planner screen (route /study) with its empty state and a Create Study Plan button",
              page.url.endswith("/study") and page.locator("[data-create]").count() == 1 and "Create Study Plan" in page.locator("[data-create]").inner_text())
        check("Home 3 · the empty planner shows no invented numbers (no progress card, no percentages)", page.locator("[data-progress]").count() == 0 and "%" not in page.inner_text(".screen"))
        shot(page, "study-02-planner-empty")
        page.locator("button[aria-label=Back]").click(); page.wait_for_selector("[data-study-home]")
        check("Home 4 · Back returns to Home", page.url.endswith("/home"))
        check("Home 5 · the bottom navigation is unchanged (no Study tab was added)", len(labels) >= 3 and not any("tudy" in x or "lanner" in x for x in labels), str(labels))
        check("Home 6 · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

    # ================================================================================================ 2 · CREATE A STUDY PLAN
    @part("create")
    def create():
        ctx, page, errs = open_app("u1", focus={})
        goto(page, "/study", "[data-create]")
        page.locator("[data-create]").first.click(); d = dialog(page); d.wait_for()
        shot(page, "study-03-create-sheet")
        vals = (d.locator("#sp-date").input_value(), d.locator("#sp-start").input_value(), d.locator("#sp-end").input_value())
        check("Create 1 · the form opens on today, starting at the next half hour, one hour long, and shows the duration by itself", vals == (TODAY, "20:00", "21:00") and d.locator("[data-duration]").inner_text().strip() == "1 h", str(vals))
        d.locator("[data-save]").click(); settle(page, 200)
        t = d.inner_text()
        check("Create 2 · saving an empty form is refused with a clear message for the title and the subject; nothing is saved", dialog(page).count() == 1 and "Enter a study title." in t and "Choose a subject or topic." in t and not sessions_of(page), t[-300:])
        d.locator("#sp-title").fill("Algebra practice"); d.locator("#sp-subject").fill("Mathematics")
        for end, label in (("19:30", "before the start"), ("20:00", "equal to the start"), ("00:30", "after midnight")):
            d.locator("#sp-end").fill(end); settle(page, 120); d.locator("[data-save]").click(); settle(page, 150)
            t = d.inner_text()
            check(f"Create 3 · an end time {label} is refused: message shown, duration blank, nothing saved", dialog(page).count() == 1 and "The end time must be after the start time" in t and d.locator("[data-duration]").inner_text().strip() == "—" and not sessions_of(page), t[-300:])
        d.locator("#sp-end").fill("20:02"); settle(page, 120); d.locator("[data-save]").click(); settle(page, 150)
        check("Create 4 · a session shorter than the minimum is refused too", dialog(page).count() == 1 and "at least" in d.inner_text() and not sessions_of(page), d.inner_text()[-200:])
        d.get_by_role("button", name="30 min", exact=True).click(); settle(page, 100)
        ok30 = d.locator("#sp-end").input_value() == "20:30" and d.locator("[data-duration]").inner_text().strip() == "30 min"
        d.get_by_role("button", name="1 h 30 min", exact=True).click(); settle(page, 100)
        check("Create 5 · quick-duration buttons set the end time and the duration follows", ok30 and d.locator("#sp-end").input_value() == "21:30" and d.locator("[data-duration]").inner_text().strip() == "1 h 30 min")
        d.locator("#sp-end").fill("21:00"); settle(page, 100)
        d.locator("[data-save]").click(); page.wait_for_selector("[role=dialog]", state="detached", timeout=3000); settle(page, 250)
        s1 = sessions_of(page)
        row = page.locator(".sp-row:has-text('Algebra practice')")
        check("Create 6 · a valid session is saved on this phone (title, subject, date, start/end as minutes, no repeat) and listed for today",
              len(s1) == 1 and (s1[0]["title"], s1[0]["subject"], s1[0]["date"], s1[0]["start"], s1[0]["end"], s1[0]["days"]) == ("Algebra practice", "Mathematics", TODAY, 1200, 1260, []) and row.count() == 1 and "Upcoming" in row.inner_text(), str(s1))
        check("Create 7 · a confirmation message is shown", "Study session saved." in toasts(page), str(toasts(page)))
        hero = page.locator("[data-hero]"); prog = page.locator("[data-progress]")
        check("Create 8 · the hero says Up next with the start time, and Today's progress counts the hour as planned with 0 % done",
              hero.get_attribute("data-hero") == "next" and "Up next" in hero.inner_text() and "08:00 PM" in hero.inner_text() and prog.get_attribute("data-progress") == "0" and "1 h" in prog.inner_text() and "0/1" in prog.inner_text(), hero.inner_text() + " | " + prog.inner_text())
        shot(page, "study-04-planner-one-session")
        page.reload(); page.wait_for_selector(".sp-row")
        keys = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('tve:'))")
        check("Create 9 · after the app is closed and reopened the session is still there; it is stored per account and versioned (the key carries the uid and v1)", page.locator(".sp-row:has-text('Algebra practice')").count() == 1 and keys == ["tve:study:v1:u1"], str(keys))
        check("Create 10 · Focus Mode is off, so planning handed nothing to the blocker", "setSnapshot" not in native(page, "calls"), str(native(page, "calls")))
        # ---- overlap
        page.locator("[data-create]").first.click(); d = dialog(page); d.wait_for()
        d.locator("#sp-title").fill("Chemistry notes")
        chip = d.locator(".sp-quick button:has-text('Mathematics')")
        has_chip = chip.count() == 1; chip.click(); same = d.locator("#sp-subject").input_value() == "Mathematics"
        d.locator("#sp-subject").fill("Chemistry")
        check("Overlap 1 · subjects used before are offered as one-tap choices", has_chip and same)
        d.locator("#sp-start").fill("20:30"); d.locator("#sp-end").fill("21:30"); settle(page, 150)
        cf = d.locator("[data-conflicts]"); ct = cf.inner_text() if cf.count() else ""
        check("Overlap 2 · a session that overlaps another one is flagged clearly, naming it, and can still be saved", cf.count() == 1 and "overlaps another study session" in ct and "Algebra practice" in ct and d.locator("[data-save]").inner_text().strip() == "Save anyway", ct)
        shot(page, "study-05-overlap-warning")
        sug = d.locator("button:has-text('Use the free slot')")
        check("Overlap 3 · the nearest free slot is suggested (right after the other session)", sug.count() == 1 and "09:00 PM – 10:00 PM" in sug.inner_text(), sug.inner_text() if sug.count() else "none")
        sug.click(); settle(page, 150)
        check("Overlap 4 · using the suggestion moves the session to that slot and the warning goes away", d.locator("#sp-start").input_value() == "21:00" and d.locator("#sp-end").input_value() == "22:00" and d.locator("[data-conflicts]").count() == 0 and d.locator("[data-save]").inner_text().strip() == "Save study plan")
        d.locator("#sp-start").fill("20:30"); d.locator("#sp-end").fill("21:30"); settle(page, 150)
        d.locator("[data-save]").click(); page.wait_for_selector("[role=dialog]", state="detached", timeout=3000); settle(page, 200)
        check("Overlap 5 · 'Save anyway' keeps both sessions: overlaps are allowed but never silent", len(sessions_of(page)) == 2 and page.locator(".sp-row").count() == 2)
        # ---- weekly
        why = add_session(page, "Physics revision", "Physics", "18:00", "19:00", weekly=["Monday", "Wednesday", "Friday"], until="2026-12-31")
        s3 = [s for s in sessions_of(page) if s["title"] == "Physics revision"]
        check("Weekly 1 · a weekly session stores the chosen weekdays (0 = Sunday) and the end date", why is None and len(s3) == 1 and s3[0]["days"] == [1, 3, 5] and s3[0]["until"] == "2026-12-31" and s3[0]["date"] == TODAY, str(s3))
        page.locator("[data-create]").first.click(); d = dialog(page); d.wait_for()
        d.locator("#sp-title").fill("Bad repeat"); d.locator("#sp-subject").fill("Test")
        d.locator("button[role=switch][aria-label='Repeat weekly']").click(); d.locator("#sp-until").fill("2026-12-01"); settle(page, 120)
        d.locator("[data-save]").click(); settle(page, 150)
        check("Weekly 2 · a repeat end date before the first study date is refused", dialog(page).count() == 1 and "before the first study date" in d.inner_text() and len(sessions_of(page)) == 3, d.inner_text()[-300:])
        d.get_by_role("button", name="Cancel", exact=True).click(); settle(page, 150)
        check("Create 11 · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

    # ================================================================================================ 3 · VIEWS: DAY, WEEK, UPCOMING, CALENDAR
    @part("views")
    def views():
        ctx, page, errs = basic()
        rows = page.locator(".sp-row")
        titles = rows.locator(".sp-title").all_inner_texts(); statuses = [r.get_attribute("data-status") for r in rows.all()]
        check("Day 1 · today lists its sessions in time order", titles == ["Physics revision", "Algebra practice", "Chemistry notes"], str(titles))
        check("Day 2 · statuses follow the clock: the 18:00 session ended without being ticked (Missed), the evening ones are Upcoming", statuses == ["missed", "upcoming", "upcoming"], str(statuses))
        chips = page.locator(".chips button").all_inner_texts()
        check("Day 3 · All / Pending / Completed filters show real counts", chips == ["All (3)", "Pending (3)", "Completed (0)"], str(chips))
        page.get_by_role("button", name="Completed (0)").click(); settle(page, 150)
        check("Day 4 · the Completed filter with nothing completed says so (no empty list)", page.locator("text=Nothing completed yet").count() == 1 and page.locator(".sp-row").count() == 0)
        page.get_by_role("button", name="All (3)").click(); settle(page, 100)
        prog = page.locator("[data-progress]"); pt = prog.inner_text()
        check("Day 5 · Today's progress is computed from the sessions: 3 h planned, 0 min completed, 3 h remaining, 0/3 sessions, one ended unticked",
              prog.get_attribute("data-progress") == "0" and "3 h" in pt and "0 min" in pt and "0/3" in pt and "1 session ended without being marked completed" in pt, pt)
        shot(page, "study-06-day-view")
        # ---- week
        seg(page, "Week"); page.wait_for_selector(".sp-week")
        days = [b.get_attribute("data-day") for b in page.locator(".sp-day").all()]
        check("Week 1 · the week strip shows seven days, Sunday first, containing today", days == [f"2026-12-{d:02d}" for d in range(6, 13)] and page.locator(".sp-day.today").get_attribute("data-day") == TODAY, str(days))
        lab = lambda ymd: page.locator(f".sp-day[data-day='{ymd}']").get_attribute("aria-label")
        check("Week 2 · each day says how many sessions and how much time are planned (Wed 3 sessions 3 h, Fri 1 session 1 h, Thu none)",
              ": 3 sessions, 3 h planned, 0 min completed" in lab("2026-12-09") and ": 1 session, 1 h planned, 0 min completed" in lab("2026-12-11") and ": 0 sessions, 0 min planned" in lab("2026-12-10"),
              f"{lab('2026-12-09')} | {lab('2026-12-11')} | {lab('2026-12-10')}")
        st = page.locator("[data-stats]").inner_text()
        check("Week 3 · the week's totals add up (4 sessions, 4 h planned, none completed)", "4 h" in st and "0 of 4" in st, st)
        shot(page, "study-07-week-view")
        page.locator(".sp-day[data-day='2026-12-11']").click(); settle(page, 200)
        r = page.locator(".sp-row")
        check("Week 4 · tapping a day opens that day; a weekly session shows its Weekly mark and Upcoming status", page.locator("[data-date]").get_attribute("data-date") == "2026-12-11" and r.count() == 1 and "Physics revision" in r.inner_text() and "Weekly" in r.inner_text() and r.get_attribute("data-status") == "upcoming", r.inner_text() if r.count() else "no rows")
        page.get_by_role("button", name="Next day").click(); settle(page, 150)
        check("Week 5 · a day without sessions shows a friendly empty state with a button to add one", page.locator("text=Nothing planned for this day").count() == 1 and page.get_by_role("button", name="Add a session on this day").count() == 1)
        page.get_by_role("button", name="Back to today").click(); settle(page, 150)
        check("Week 6 · 'Back to today' returns to today", page.locator("[data-date]").get_attribute("data-date") == TODAY)
        # ---- upcoming
        seg(page, "Upcoming")
        up = page.locator(".sp-row"); phys = page.locator(".sp-row:has-text('Physics revision')")
        check("Upcoming 1 · lists today's coming sessions and every future occurrence of the weekly one up to its end date (9 of them)", up.count() == 11 and phys.count() == 9, f"{up.count()} {phys.count()}")
        last = page.locator(".sp-row:has-text('Physics revision')").last
        body = page.inner_text(".screen")
        check("Upcoming 2 · the weekly series stops at its end date (last one Wed 30 Dec; nothing in January)", "Wed 30 Dec" in body and "Jan" not in body.replace("January", ""), last.inner_text())
        shot(page, "study-08-upcoming")
        # ---- calendar
        seg(page, "Day")
        page.get_by_role("button", name="Open the calendar", exact=True).click(); d = dialog(page); d.wait_for()
        marked = d.locator(".sp-cal button.has:not(.out)").count()
        check("Calendar 1 · the calendar sheet opens on this month and dots the days that have sessions (9, 11, 14, 16, 18, 21, 23, 25, 28, 30 Dec)", "December 2026" in d.inner_text() and marked == 10, f"{marked}")
        shot(page, "study-09-calendar")
        d.locator("button[aria-label^='Friday, 11 December 2026']").click(); page.wait_for_selector("[role=dialog]", state="detached"); settle(page, 150)
        check("Calendar 2 · picking a date opens that day", page.locator("[data-date]").get_attribute("data-date") == "2026-12-11" and page.locator(".sp-row:has-text('Physics revision')").count() == 1)
        page.get_by_role("button", name="Open the calendar", exact=True).click(); d = dialog(page); d.wait_for()
        d.get_by_role("button", name="Next month").click(); settle(page, 100)
        jan = "January 2027" in d.inner_text(); none_next = d.locator(".sp-cal button.has:not(.out)").count()
        d.get_by_role("button", name="Go to today").click(); page.wait_for_selector("[role=dialog]", state="detached"); settle(page, 150)
        check("Calendar 3 · other months show no dots, and 'Go to today' comes back to today", jan and none_next == 0 and page.locator("[data-date]").get_attribute("data-date") == TODAY, f"{jan} {none_next}")
        check("Views · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

    # ================================================================================================ 4 · COMPLETE, EDIT, RESCHEDULE, DELETE
    @part("change")
    def change():
        ctx, page, errs = basic()
        algebra = page.locator(".sp-row:has-text('Algebra practice')"); phys = page.locator(".sp-row:has-text('Physics revision')")
        check("Done 1 · a session that has not started cannot be ticked off (the tick is disabled and says why)", algebra.locator(".sp-check").is_disabled() and "before it starts" in (algebra.locator(".sp-check").get_attribute("aria-label") or ""), algebra.locator(".sp-check").get_attribute("aria-label") or "")
        phys.locator(".sp-check").click(); settle(page, 200)
        check("Done 2 · a session that has started (here: ended unticked) can be marked completed; the row, the message and the progress follow",
              phys.get_attribute("data-status") == "done" and "Marked as completed." in toasts(page) and page.locator("[data-progress]").get_attribute("data-progress") == "33", f"{phys.get_attribute('data-status')} {page.locator('[data-progress]').get_attribute('data-progress')}")
        phys.locator(".sp-check").click(); settle(page, 200)
        check("Done 3 · it can be un-ticked again (back to Missed, 0 %)", phys.get_attribute("data-status") == "missed" and page.locator("[data-progress]").get_attribute("data-progress") == "0")
        advance(page, 35)                                                     # 20:05 — Algebra is now running
        hero = page.locator("[data-hero]")
        check("Done 4 · when the time comes the session is 'Studying now' with its end, and the ticking-off button is on the hero", hero.get_attribute("data-hero") == "active" and "Studying now" in hero.inner_text() and "Algebra practice" in hero.inner_text(), hero.inner_text())
        shot(page, "study-10-studying-now")
        hero.get_by_role("button", name="Mark completed").click(); settle(page, 250)
        check("Done 5 · marking the running session completed updates the hero (next: Chemistry) and Today's progress (60 of 180 min = 33 %)",
              algebra.get_attribute("data-status") == "done" and page.locator("[data-hero]").get_attribute("data-hero") == "next" and "Chemistry notes" in page.locator("[data-hero]").inner_text() and page.locator("[data-progress]").get_attribute("data-progress") == "33", page.locator("[data-hero]").inner_text())
        # ---- details + edit
        open_row(page, "Chemistry notes"); d = dialog(page); dt = d.inner_text()
        check("Detail 1 · the details sheet shows every field: subject, date, time, duration, repeat", all(x in dt for x in ("Chemistry notes", "Chemistry", "Wednesday, 9 December 2026", "08:30 PM", "09:30 PM", "1 h")) and "Repeat" in dt, dt)
        d.get_by_role("button", name="Edit", exact=True).click(); d2 = dialog(page); d2.wait_for()
        check("Edit 1 · Edit opens the same form filled with the session", d2.locator("#sp-title").input_value() == "Chemistry notes" and d2.locator("#sp-start").input_value() == "20:30")
        d2.locator("#sp-title").fill("Chemistry notes (edited)"); d2.locator("[data-save]").click(); page.wait_for_selector("[role=dialog]", state="detached", timeout=3000); settle(page, 200)
        chem = [s for s in sessions_of(page) if s["title"].startswith("Chemistry")]
        check("Edit 2 · saving writes the change (same session, new title) and confirms", len(chem) == 1 and chem[0]["title"] == "Chemistry notes (edited)" and page.locator(".sp-row:has-text('(edited)')").count() == 1 and "Changes saved." in toasts(page), f"{chem} {toasts(page)}")
        # ---- reschedule
        open_row(page, "(edited)"); d = dialog(page); d.get_by_role("button", name="Reschedule", exact=True).click(); d3 = dialog(page); d3.wait_for()
        d3.locator("#rs-date").fill(TOMORROW); d3.locator("#rs-start").fill("09:00"); d3.locator("#rs-end").fill("10:00"); settle(page, 150)
        d3.locator("[data-save]").click(); page.wait_for_selector("[role=dialog]", state="detached", timeout=3000); settle(page, 250)
        moved = [s for s in sessions_of(page) if s["title"].startswith("Chemistry")]
        check("Reschedule 1 · a one-time session moves to the new date and time; the planner follows it to that day and confirms",
              len(moved) == 1 and (moved[0]["date"], moved[0]["start"], moved[0]["end"]) == (TOMORROW, 540, 600) and page.locator("[data-date]").get_attribute("data-date") == TOMORROW and page.locator(".sp-row:has-text('(edited)')").count() == 1 and "Session rescheduled." in toasts(page), f"{moved} {toasts(page)}")
        page.get_by_role("button", name="Back to today").click(); settle(page, 150)
        check("Reschedule 2 · it is no longer listed today", page.locator(".sp-row:has-text('(edited)')").count() == 0)
        # ---- delete a one-time session: cancel first, then confirm
        page.get_by_role("button", name="Next day").click(); settle(page, 150)
        page.evaluate("window.__ALERT_ACCEPT__ = false")
        open_row(page, "(edited)"); dialog(page).get_by_role("button", name="Delete", exact=True).click(); settle(page, 200)
        kept = len([s for s in sessions_of(page) if s["title"].startswith("Chemistry")]) == 1
        check("Delete 1 · deleting asks first; cancelling keeps the session", "Delete this study session?" in alerts(page) and kept, str(alerts(page)))
        page.evaluate("window.__ALERT_ACCEPT__ = true")
        dialog(page).get_by_role("button", name="Delete", exact=True).click(); settle(page, 250)
        check("Delete 2 · confirming deletes it for good (storage, list and message)", not [s for s in sessions_of(page) if s["title"].startswith("Chemistry")] and page.locator(".sp-row").count() == 0 and "Session deleted." in toasts(page) and dialog(page).count() == 0)
        # ---- weekly: delete one day, reschedule one day, delete the series
        go_to(page, "2026-12-11"); open_row(page, "Physics revision"); dialog(page).get_by_role("button", name="Delete", exact=True).click(); dd = dialog(page)
        check("Delete 3 · a weekly session asks what to delete: only this day, or the whole series", "repeats every week" in dd.inner_text() and dd.locator("[data-delete-one]").count() == 1 and dd.locator("[data-delete-all]").count() == 1, dd.inner_text())
        dd.locator("[data-delete-one]").click(); settle(page, 250)
        series = [s for s in sessions_of(page) if s["days"]]
        check("Delete 4 · 'Only this day' removes just that day: the series keeps its other days and marks the removed one", len(series) == 1 and "2026-12-11" in series[0]["skip"] and series[0]["days"] == [1, 3, 5] and page.locator(".sp-row").count() == 0, str(series))
        go_to(page, "2026-12-14"); open_row(page, "Physics revision"); dialog(page).get_by_role("button", name="Reschedule", exact=True).click(); d3 = dialog(page); d3.wait_for()
        check("Reschedule 3 · rescheduling one day of a weekly session says that only that day moves", "Only this day moves" in d3.inner_text(), d3.inner_text()[:200])
        d3.locator("#rs-start").fill("15:00"); d3.locator("#rs-end").fill("16:00"); settle(page, 120); d3.locator("[data-save]").click(); page.wait_for_selector("[role=dialog]", state="detached", timeout=3000); settle(page, 250)
        sess = sessions_of(page); series = [s for s in sess if s["days"]]; single = [s for s in sess if not s["days"] and s["title"] == "Physics revision"]
        check("Reschedule 4 · that day became its own one-time session at the new time, and the series skips it (the other weeks are untouched)",
              len(series) == 1 and "2026-12-14" in series[0]["skip"] and len(single) == 1 and (single[0]["date"], single[0]["start"], single[0]["end"]) == ("2026-12-14", 900, 960), str(sess))
        go_to(page, "2026-12-16"); open_row(page, "Physics revision"); dialog(page).get_by_role("button", name="Delete", exact=True).click(); dialog(page).locator("[data-delete-all]").click(); settle(page, 300)
        sess = sessions_of(page)
        check("Delete 5 · 'The whole weekly series' asks to confirm, then removes the series (the separately moved day stays)", "Delete the whole weekly series?" in alerts(page) and not [s for s in sess if s["days"]] and len([s for s in sess if s["title"] == "Physics revision"]) == 1, f"{alerts(page)} {sess}")
        check("Change · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

    # ================================================================================================ 5 · FOCUS MODE CARD, APP PICKER, PERMISSION FLOW
    @part("focus")
    def focus_card():
        # ---- a browser: no blocker
        ctx, page, errs = open_app("u1", native=False, focus=None)
        goto(page, "/settings", "[data-focus-card]")
        check("Focus 1 · in a browser the card says it needs the Android app and its switch is disabled (nothing can be turned on that cannot work)", "Focus Mode needs the Android app" in page.locator("[data-focus-card]").inner_text() and master(page).is_disabled() and master(page).get_attribute("aria-checked") == "false")
        ctx.close()
        ctx, page, errs = open_app("u1", native=True, focus=None)
        goto(page, "/settings", "[data-focus-card]")
        check("Focus 2 · an Android build made without the blocker plugin says the same instead of pretending", "Focus Mode needs the Android app" in page.locator("[data-focus-card]").inner_text() and master(page).is_disabled())
        ctx.close()
        # ---- Android with the blocker, permission not given yet
        ctx, page, errs = open_app("u1", native=True, focus={})
        goto(page, "/settings", "[data-focus-card]")
        card = page.locator("[data-focus-card]")
        check("Focus 3 · off by default: 'Focus Mode is off — your apps are never blocked'; the other options appear only when it is switched on", level(page) == "off" and "Your apps are never blocked." in card.inner_text() and auto_switch(page).count() == 0 and page.locator("[data-manage]").count() == 0)
        shot(page, "study-11-focus-off")
        master(page).click(); dialog(page).wait_for(); page.wait_for_selector(".fa-row")
        d = dialog(page)
        n0 = d.locator(".fa-row").count()
        check("Picker 1 · switching Focus on for the first time opens the app picker, listing the apps the phone reported, 40 at a time", "Choose apps to block" in d.inner_text() and n0 == 40 and d.locator("[data-more]").count() == 1, f"{n0}")
        shot(page, "study-12-picker")
        d.locator("[data-more]").click(); settle(page, 200)
        pk = d.locator(".fa-row").evaluate_all("els => els.map(e => e.dataset.pkg)")
        check("Picker 2 · 'Show more' loads the rest (60 apps: 64 on the phone minus the 4 never offered)", len(pk) == 60 and d.locator("[data-more]").count() == 0, f"{len(pk)}")
        check("Picker 3 · never offered: Settings, Phone, Tech Verse Exam itself, the phone's keyboard — but Facebook and Instagram are", all(p not in pk for p in NEVER_LISTED) and FB in pk and IG in pk, str([p for p in NEVER_LISTED if p in pk]))
        d.locator("input[type=search]").fill("face"); settle(page, 150)
        check("Picker 4 · search finds apps by name", d.locator(".fa-row").count() == 1 and d.locator(".fa-row").first.get_attribute("data-pkg") == FB)
        d.locator("input[type=search]").fill("com.insta"); settle(page, 150)
        check("Picker 5 · …and by package name", d.locator(".fa-row").count() == 1 and d.locator(".fa-row").first.get_attribute("data-pkg") == IG)
        d.locator("input[type=search]").fill(""); settle(page, 100)
        chips = d.locator(".chips button").all_inner_texts()
        d.get_by_role("button", name=re.compile(r"^Social & chat")).click(); settle(page, 150)
        check("Picker 6 · category filter chips carry counts and narrow the list (Social: Facebook, Instagram, WhatsApp)", any(x.startswith("Social & chat (3)") for x in chips) and sorted(d.locator(".fa-row").evaluate_all("els => els.map(e => e.dataset.pkg)")) == sorted([FB, IG, WA]), str(chips))
        d.locator("[data-select-all]").click(); settle(page, 150)
        check("Picker 7 · 'Select all shown' selects what the filter shows, and the count and the saved choice follow at once (auto-save)", "3 selected" in d.locator("[data-selected-count]").inner_text() and apps_of(page) == sorted([FB, IG, WA]), f"{apps_of(page)} {prefs_of(page)}")
        d.locator("[data-clear]").click(); settle(page, 150)
        check("Picker 8 · 'Clear shown' removes them again", "0 selected" in d.locator("[data-selected-count]").inner_text() and apps_of(page) == [])
        d.get_by_role("button", name=re.compile(r"^All \(")).click(); settle(page, 100)
        d.locator(f"[data-pkg='{FB}']").click(); d.locator(f"[data-pkg='{IG}']").click(); settle(page, 200)
        check("Picker 9 · tapping an app toggles it; the choice is saved straight away with the app's real package name", d.locator(f"[data-pkg='{FB}']").get_attribute("aria-checked") == "true" and apps_of(page) == sorted([FB, IG]) and prefs_of(page).get("enabled") is True, str(prefs_of(page)))
        icon_calls = [c for c in native(page, "calls") if c.startswith("getIcons")]
        check("Picker 10 · icons are asked for from the phone in small groups (never more than 40 per call) and shown in the rows", icon_calls and all(int(c.split(":")[1]) <= 40 for c in icon_calls) and d.locator(".fa-row img").count() > 0, str(icon_calls))
        d.locator("[data-done]").click(); page.wait_for_selector("[role=dialog]", state="detached"); settle(page, 300)
        shot(page, "study-13-focus-denied")
        pills = page.locator(".fm-pill").all_inner_texts()
        check("Focus 4 · Done returns to the card, which lists the chosen apps", "Facebook" in " ".join(pills) and "Instagram" in " ".join(pills) and "2 selected" in card.inner_text(), f"{pills} {card.inner_text()[:200]}")
        check("Focus 5 · permission missing: the card says blocking is NOT active (never 'on' just because a switch is on) and offers to allow it", level(page) == "needs-permission" and page.locator("[data-permission='denied']").count() == 1 and page.locator("[data-allow]").count() == 2 and "Not allowed" in card.inner_text(), level(page))
        rows = page.locator("[data-perm]").evaluate_all("els => els.map(e => [e.dataset.perm, e.dataset.granted])")
        check("Focus 5b · one row per switch — Usage access and Display over other apps are off, the optional Notifications row is on and offers nothing", rows == [["usage", "false"], ["overlay", "false"], ["notifications", "true"]] and page.locator("[data-allow='usage']").count() == 1 and page.locator("[data-allow='overlay']").count() == 1 and page.locator("[data-allow='notifications']").count() == 0 and "optional" in card.inner_text(), str(rows))
        check("Focus 6 · Android 13+: the 'Restricted setting' hint for apps installed outside Google Play is shown", "restricted" in card.inner_text().lower(), card.inner_text()[-400:])
        pl = plan(page)
        check("Focus 7 · the plan handed to the blocker is armed, with the chosen packages and (no sessions yet) no rules", bool(pl) and pl["enabled"] is True and sorted(pl["blocked"]) == sorted([FB, IG]) and pl["rules"] == [], str(pl))
        # ---- the disclosure comes before Android's settings
        page.locator("[data-allow='usage']").click(); dd = dialog(page); dd.wait_for()
        check("Permission 1 · tapping 'Turn on' first shows the prominent disclosure (naming both permissions); nothing has been opened yet", "only for detecting which of the apps you selected is in the foreground and for enforcing Focus Mode" in dd.inner_text() and "Usage access" in dd.inner_text() and "Display over other apps" in dd.inner_text() and native(page, "opened") == [], str(native(page, "opened")))
        shot(page, "study-14-disclosure")
        dd.get_by_role("button", name="Not now").click(); settle(page, 150)
        check("Permission 2 · 'Not now' closes it and opens nothing", dialog(page).count() == 0 and native(page, "opened") == [])
        page.locator("[data-allow='usage']").click(); dialog(page).locator("[data-agree]").click(); settle(page, 250)
        check("Permission 3 · only the explicit 'Agree' button opens Android's Usage access page — the one the person asked for", native(page, "opened") == ["usage"] and dialog(page).count() == 0, str(native(page, "opened")))
        page.locator("[data-allow='overlay']").click(); settle(page, 250)
        check("Permission 3b · the disclosure is not repeated for the second switch: its Android page opens straight away", native(page, "opened") == ["usage", "overlay"] and dialog(page).count() == 0, str(native(page, "opened")))
        # ---- the person switches the first one on in Android, comes back, then the second
        set_native(page, usage=True); resume(page)
        rows = page.locator("[data-perm]").evaluate_all("els => els.map(e => [e.dataset.perm, e.dataset.granted])")
        check("Permission 4a · back from Android settings with only Usage access on: '1 of 2 allowed', that row shows 'On', and blocking is still not active", rows[0] == ["usage", "true"] and rows[1] == ["overlay", "false"] and page.locator("[data-permission='denied']").count() == 1 and "1 of 2 allowed" in card.inner_text() and level(page) == "needs-permission" and page.locator("[data-allow='usage']").count() == 0 and page.locator("[data-allow='overlay']").count() == 1, f"{rows} {level(page)}")
        check("Permission 4b · …and the card names only the switch that is still missing", "Turn on “Display over other apps” for" in card.inner_text() and "Turn on “Usage access”" not in card.inner_text(), card.inner_text()[:600])
        set_native(page, overlay=True, running=True); resume(page)
        check("Permission 4 · with both switches on and the blocker running the card shows 'Allowed' — still not 'active' (no session is running)", page.locator("[data-permission='granted']").count() == 1 and level(page) in ("idle", "ready") and page.locator("[data-allow]").count() == 0, level(page))
        auto_switch(page).click(); settle(page, 300)
        check("Auto 1 · turning Automatic Study Schedule Integration off says automatic blocking is off, and the blocker gets an empty plan", level(page) == "auto-off" and plan(page)["enabled"] is False and plan(page)["blocked"] == [], f"{level(page)} {plan(page)}")
        auto_switch(page).click(); settle(page, 300)
        check("Auto 2 · turning it on again re-arms the blocker with the same apps", level(page) in ("idle", "ready") and plan(page)["enabled"] is True and len(plan(page)["blocked"]) == 2, level(page))
        page.locator("[data-preview]").click(); settle(page, 150)
        check("Preview · 'Preview the Focus screen' asks the phone to show the blocking screen", "preview" in native(page, "opened"))
        set_native(page, overlay=False); resume(page); page.locator("[data-preview]").click(); settle(page, 250)
        check("Preview 2 · without 'Display over other apps' the preview cannot be shown, and the card says what to turn on first", any("Turn on “Display over other apps” first" in t for t in toasts(page)), str(toasts(page)))
        set_native(page, overlay=True); resume(page)
        master(page).click(); settle(page, 300)
        check("Focus 8 · switching Focus Mode off releases everything: the blocker gets an empty plan and the chosen apps stay remembered", plan(page)["enabled"] is False and plan(page)["blocked"] == [] and len(prefs_of(page)["apps"]) == 2 and level(page) == "off" and "Focus Mode is off. Nothing will be blocked." in toasts(page), f"{level(page)} {toasts(page)}")
        check("Focus 9 · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

        # ---- on with no apps chosen
        ctx, page, errs = open_app("u1", native=True, focus={"permission": True, "running": True})
        goto(page, "/settings", "[data-focus-card]")
        master(page).click(); dialog(page).wait_for(); page.wait_for_selector(".fa-row"); dialog(page).locator("[data-done]").click(); settle(page, 300)
        pl = plan(page)
        check("Focus 10 · Focus on but no app chosen: the card says to choose apps (a clear setup message), and nothing is armed", level(page) == "needs-apps" and "Choose the apps to block" in page.locator("[data-focus-card]").inner_text() and (pl is None or pl["enabled"] is False), f"{level(page)} {pl}")
        ctx.close()
        # ---- both switches on but the service not running
        ctx, page, errs = open_app("u1", native=True, focus={"permission": True, "running": False})
        goto(page, "/settings", "[data-focus-card]"); master(page).click(); dialog(page).wait_for(); page.wait_for_selector(".fa-row"); pick_apps(page, [FB])
        check("Permission 5 · both switches on in Android but the service is not running: the card says so and never claims it works", level(page) == "not-running" and page.locator("[data-permission='stalled']").count() == 1 and "On, but not running" in page.locator("[data-focus-card]").inner_text(), level(page))
        check("Permission 6 · …and offers no Android page to open (nothing is missing) but a 'Check again'", page.locator("[data-allow]").count() == 0 and page.locator("[data-recheck]").count() == 1, str(page.locator("[data-allow]").count()))
        n_before = native(page, "calls").count("getStatus")
        page.locator("[data-recheck]").click(); settle(page, 400)
        check("Permission 6b · 'Check again' asks the blocker again — and is still honest while it is not running", native(page, "calls").count("getStatus") > n_before and level(page) == "not-running", f"{level(page)} {native(page, 'calls')}")
        set_native(page, running=False, starting=True); resume(page)
        check("Permission 7 · a start that was just requested reads 'Starting the app blocker…' (not a scary failure, and never a success)", level(page) == "starting" and "Starting the app blocker" in page.locator("[data-focus-card]").inner_text() and page.locator("[data-permission='checking']").count() == 1, level(page))
        set_native(page, running=True, starting=False); native_changed(page); resume(page)
        check("Permission 8 · once the blocker is up the card shows 'Allowed' and 'ready'", page.locator("[data-permission='granted']").count() == 1 and level(page) in ("idle", "ready"), level(page))
        ctx.close()
        # ---- the optional notification switch
        ctx, page, errs = open_app("u1", native=True, focus={"permission": True, "running": True, "notifications": False})
        goto(page, "/settings", "[data-focus-card]"); master(page).click(); dialog(page).wait_for(); page.wait_for_selector(".fa-row"); pick_apps(page, [FB])
        check("Permission 9 · Notifications off is only a suggestion: blocking is still 'ready', and its row offers 'Turn on' without any disclosure", level(page) in ("idle", "ready") and page.locator("[data-permission='granted']").count() == 1 and page.locator("[data-allow]").count() == 1 and page.locator("[data-allow='notifications']").count() == 1, level(page))
        page.locator("[data-allow='notifications']").click(); settle(page, 250)
        check("Permission 10 · …it opens the app's notification settings straight away", native(page, "opened") == ["notifications"] and dialog(page).count() == 0, str(native(page, "opened")))
        ctx.close()
        # ---- one switch on its own is not enough
        ctx, page, errs = open_app("u1", native=True, focus={"usage": True, "overlay": False, "running": False})
        goto(page, "/settings", "[data-focus-card]"); master(page).click(); dialog(page).wait_for(); page.wait_for_selector(".fa-row"); pick_apps(page, [FB])
        check("Permission 11 · only Usage access is on: blocking is not active and the card asks for the other switch only", level(page) == "needs-permission" and "Turn on “Display over other apps” for" in page.locator("[data-focus-card]").inner_text() and page.locator("[data-allow='overlay']").count() == 1 and page.locator("[data-allow='usage']").count() == 0, level(page))
        ctx.close()
        # ---- the blocker does not answer
        saved = json.dumps({"v": 1, "enabled": True, "auto": True, "apps": [{"p": FB, "l": "Facebook"}]})
        ctx, page, errs = open_app("u1", native=True, focus={"fail": {"status": True, "set": True}}, local={focus_key("u1"): saved})
        goto(page, "/settings", "[data-focus-card]"); settle(page, 500)
        check("Focus 11 · when the blocker never answers the card says it couldn't check — not 'Checking…' for ever and never 'active'", level(page) == "check-failed" and page.locator("[data-permission='unknown']").count() == 1 and "Couldn't check the app blocker" in page.locator("[data-focus-card]").inner_text(), level(page))
        set_native(page, fail={}); page.get_by_role("button", name="Check again").click(); settle(page, 500)
        check("Focus 12 · 'Check again' recovers once the blocker answers", level(page) != "check-failed" and page.locator("[data-permission='denied']").count() == 1, level(page))
        ctx.close()
        # ---- the list of apps cannot be read / uninstalled apps stay visible
        saved = json.dumps({"v": 1, "enabled": True, "auto": True, "apps": [{"p": "com.gone.app", "l": "Gone App"}, {"p": FB, "l": "Facebook"}]})
        ctx, page, errs = open_app("u1", native=True, focus={"fail": {"list": True}}, local={focus_key("u1"): saved})
        goto(page, "/settings", "[data-focus-card]"); page.locator("[data-manage]").click(); dialog(page).wait_for()
        page.wait_for_selector("text=Couldn't read the apps installed on this phone", timeout=5000)
        check("Picker 11 · if the phone can't list its apps the picker says so, with a Retry (and no made-up list)", dialog(page).locator(".fa-row").count() == 0 and dialog(page).get_by_role("button", name="Retry").count() == 1)
        set_native(page, fail={}); dialog(page).get_by_role("button", name="Retry").click(); page.wait_for_selector(".fa-row", timeout=5000)
        gone = dialog(page).locator("[data-pkg='com.gone.app']")
        check("Picker 12 · an app that was chosen but is no longer installed stays visible, marked, so it can be removed", gone.count() == 1 and "Not installed on this phone" in gone.inner_text() and gone.get_attribute("aria-checked") == "true")
        gone.click(); settle(page, 200)
        check("Picker 13 · …and unticking it removes it from the saved choice", apps_of(page) == [FB], str(prefs_of(page)))
        ctx.close()

    # ================================================================================================ 6 · AUTOMATIC ACTIVATION OVER AN EVENING
    @part("timeline")
    def timeline():
        ctx, page, errs = open_app("u1", native=True, focus={"permission": True, "running": True})
        goto(page, "/study", "[data-create]")
        for a in (("Algebra", "Mathematics", "19:45", "20:30"), ("Geometry", "Geometry", "20:30", "21:15"), ("Late reading", "Reading", "21:30", "22:00")):
            assert add_session(page, *a) is None
        enable_focus(page)
        pl = plan(page)
        check("Auto 1 · with Focus on, the blocker holds the plan: 3 sessions as rules, the two chosen apps, armed", bool(pl) and pl["enabled"] and len(pl["rules"]) == 3 and sorted(pl["blocked"]) == sorted([FB, IG]), str(pl)[:300])
        check("Auto 2 · the plan carries only what blocking needs: subject label, date, times, repeat marks — no titles, no notes", all(set(r) == {"id", "label", "date", "start", "end", "days", "until", "skip", "done"} for r in pl["rules"]) and {r["label"] for r in pl["rules"]} == {"Mathematics", "Geometry", "Reading"}, str(pl["rules"][:1]))
        check("Auto 3 · 19:30, before the first session: Focus is ready, not active, and nothing is blocked", level(page) == "ready" and not would_block(page, FB), level(page))
        shot(page, "study-15-focus-ready")
        advance(page, 16)                                                      # ≈19:46 — Algebra started at 19:45
        card = page.locator("[data-focus-card]").inner_text()
        check("Auto 4 · a session starts → Focus activates by itself: the card says active, with the subject and the time the apps are released (09:15 PM: the next session follows straight on, so the run ends there), and the chosen apps are blocked (others are not)",
              level(page) == "active" and "09:15 PM" in card and "Mathematics" in card and would_block(page, FB) and would_block(page, IG) and not would_block(page, "com.android.chrome") and not would_block(page, WA), card[:300])
        shot(page, "study-16-focus-active")
        nav(page, "/study", "[data-create]")
        check("Auto 5 · the planner shows the same: 'Studying now' and an active Focus strip", page.locator("[data-hero='active']").count() == 1 and page.locator("[data-focus='active']").count() == 1)
        nav(page, "/home", "[data-study-home]")
        check("Auto 6 · Home's Study Planner card shows 'Studying now' too", "Studying now" in page.locator("[data-study-home]").inner_text(), page.locator("[data-study-home]").inner_text())
        advance(page, 41.5)                                                    # ≈20:28 — then sample once a minute across 20:30, when Geometry takes over from Algebra
        samples = []
        for _ in range(5):
            samples.append(would_block(page, FB)); advance(page, 1, 150)
        check("Auto 7 · a session that follows straight after keeps Focus on without a gap (blocked at every minute from 20:28 to 20:32)", all(samples), str(samples))
        nav(page, "/settings", "[data-focus-card]"); card = page.locator("[data-focus-card]").inner_text()
        check("Auto 8 · …and the end time is the end of the whole run (09:15 PM), with the new subject", level(page) == "active" and "09:15 PM" in card and "Geometry" in card, card[:300])
        advance(page, 44)                                                      # ≈21:17 — released
        check("Auto 9 · the last session of the run ends → the apps are released and nothing is blocked; the card is ready for the next session (09:30 PM)", not would_block(page, FB) and level(page) == "ready" and "09:30 PM" in page.locator("[data-focus-card]").inner_text(), level(page))
        advance(page, 15)                                                      # ≈21:32 — Late reading
        check("Auto 10 · the next session (after a gap) activates Focus again", would_block(page, FB) and level(page) == "active", level(page))
        nav(page, "/study", "[data-hero]")
        page.locator("[data-hero]").get_by_role("button", name="Mark completed").click(); settle(page, 600)
        check("Auto 11 · marking the running session completed releases the apps at once (the plan the blocker holds now marks that day done)", not would_block(page, FB) and any(r["done"] for r in plan(page)["rules"]), str(plan(page)["rules"][-1]))
        advance(page, 40)
        nav(page, "/settings", "[data-focus-card]")
        check("Auto 12 · after the last session nothing is blocked and the card says there is nothing more to come today", not would_block(page, FB) and level(page) == "idle" and "no study session planned" in page.locator("[data-focus-card]").inner_text(), level(page))
        check("Auto 13 · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

    # ================================================================================================ 7 · EDITING / DELETING THE ACTIVE SESSION, PERMISSION LOSS, RESTART
    @part("active")
    def active():
        def started():
            ctx, page, errs = open_app("u1", native=True, focus={"permission": True, "running": True})
            goto(page, "/study", "[data-create]")
            assert add_session(page, "Calculus", "Mathematics", "19:00", "20:00") is None
            enable_focus(page); nav(page, "/study", "[data-create]")
            return ctx, page, errs
        ctx, page, errs = started()
        check("Active 1 · a session that is running when Focus is switched on blocks at once (no waiting for the next minute)", would_block(page, FB) and page.locator("[data-focus='active']").count() == 1)
        open_row(page, "Calculus"); dialog(page).get_by_role("button", name="Edit", exact=True).click(); d = dialog(page); d.wait_for()
        d.locator("#sp-end").fill("19:45"); d.locator("[data-save]").click(); page.wait_for_selector("[role=dialog]", state="detached"); settle(page, 500)
        r = plan(page)["rules"]
        check("Active 2 · editing the running session recalculates: the blocker's plan now ends at 19:45 (1185) and Focus is still active", len(r) == 1 and r[0]["end"] == 1185 and would_block(page, FB), str(r))
        open_row(page, "Calculus"); dialog(page).get_by_role("button", name="Edit", exact=True).click(); d = dialog(page); d.wait_for()
        d.locator("#sp-date").fill(TOMORROW); d.locator("[data-save]").click(); page.wait_for_selector("[role=dialog]", state="detached"); settle(page, 500)
        check("Active 3 · moving the running session to another day releases the apps immediately", not would_block(page, FB) and plan(page)["rules"][0]["date"] == TOMORROW)
        ctx.close()
        ctx, page, errs = started()
        open_row(page, "Calculus"); dialog(page).get_by_role("button", name="Delete", exact=True).click(); settle(page, 600)
        check("Active 4 · deleting the running session releases the apps immediately and the blocker's plan has no sessions left", not would_block(page, FB) and plan(page)["rules"] == [], str(plan(page)))
        ctx.close()
        ctx, page, errs = started()
        set_native(page, permission=False, running=False); native_changed(page); resume(page)
        nav(page, "/settings", "[data-focus-card]")
        check("Active 5 · if the two switches are turned off during a session, nothing is blocked and the app says blocking is not active (never 'Focus is active')",
              not would_block(page, FB) and level(page) == "needs-permission" and "Focus is active" not in page.inner_text("body"), level(page))
        set_native(page, overlay=True, usage=False, running=True); native_changed(page); resume(page)
        check("Active 5b · with only one of the two switches back on, still nothing is blocked and the app does not say 'Focus is active'", not would_block(page, FB) and level(page) == "needs-permission" and "Focus is active" not in page.inner_text("body"), level(page))
        set_native(page, usage=True, overlay=True, running=True); native_changed(page); resume(page)
        check("Active 6 · both switched on again → blocking resumes by itself", would_block(page, FB) and level(page) == "active", level(page))
        set_native(page, calls=[])
        page.reload(); page.wait_for_selector("[data-focus-card]", timeout=10000); settle(page, 700)
        check("Active 7 · closing and reopening the app mid-session: the blocker still holds the plan, the app finds it up to date and does not re-send it, Focus stays active",
              "setSnapshot" not in native(page, "calls") and would_block(page, FB) and level(page) == "active", f"{native(page, 'calls')} {level(page)}")
        set_native(page, plan="", calls=[])
        page.reload(); page.wait_for_selector("[data-focus-card]", timeout=10000); settle(page, 800)
        check("Active 8 · if the blocker lost its plan, the app hands it over again when it opens", native(page, "calls").count("setSnapshot") == 1 and would_block(page, FB), str(native(page, "calls")))
        set_native(page, plan="", calls=[], fail={"set": True})
        page.reload(); page.wait_for_selector("[data-focus-card]", timeout=10000); settle(page, 800)
        check("Active 9 · if the blocker refuses the plan the card says it couldn't update the blocker — it never shows 'ready' or 'active' on its own belief", level(page) == "sync-failed" and not would_block(page, FB), level(page))
        check("Active 10 · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

    # ================================================================================================ 8 · DATA: ACCOUNTS, SIGN-OUT, CLEAR, DAMAGED, OFFLINE, STORAGE FULL
    @part("safety")
    def safety():
        ctx, page, errs = open_app("u1", native=True, focus={"permission": True, "running": True})
        goto(page, "/study", "[data-create]")
        assert add_session(page, "Secret revision", "Biology", "19:00", "20:00") is None          # running now (it is 19:30), so "blocking" is a real, visible state
        enable_focus(page, [FB]); nav(page, "/study", "[data-create]")
        keys = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('tve:')).sort()")
        check("Data 1 · the planner and the Focus choices are saved per account (keys carry the uid), and the first account's running session is blocking Facebook", keys == ["tve:focus:v1:u1", "tve:study:v1:u1"] and would_block(page, FB), str(keys))
        page.evaluate("localStorage.setItem('__who', 'a1')"); page.reload(); page.wait_for_selector("[data-create]", timeout=10000); settle(page, 700)
        check("Data 2 · another account on the same phone sees none of it: empty planner, and the blocker no longer holds the first account's plan or apps",
              page.locator(".sp-row").count() == 0 and "Secret revision" not in page.inner_text("body") and "Biology" not in (native(page, "plan") or "") and FB not in (native(page, "plan") or "") and not would_block(page, FB), str(native(page, "plan"))[:200])
        check("Data 3 · the first account's data is still on the phone, untouched", len(sessions_of(page, "u1")) == 1 and prefs_of(page, "u1").get("enabled") is True and sessions_of(page, "a1") == [])
        page.evaluate("localStorage.setItem('__who', 'u1')"); page.reload(); page.wait_for_selector(".sp-row", timeout=10000); settle(page, 800)
        check("Data 4 · signing back in restores everything and hands the blocker the plan again", page.locator(".sp-row:has-text('Secret revision')").count() == 1 and plan(page) and plan(page)["enabled"] is True and FB in plan(page)["blocked"] and would_block(page, FB), str(native(page, "plan"))[:200])
        page.evaluate("localStorage.setItem('__who', '')"); page.reload(); page.wait_for_selector("input[type=email], input[type=password]", timeout=10000); settle(page, 700)
        check("Data 5 · signed out: the blocker is told to forget the plan (a signed-out phone blocks nothing), while the saved data stays for the next sign-in",
              native(page, "plan") == "" and not would_block(page, FB) and "clearSnapshot" in native(page, "calls") and len(sessions_of(page, "u1")) == 1, f"{native(page, 'plan')[:80]!r} {native(page, 'calls')}")
        page.evaluate("localStorage.setItem('__who', 'u1')"); goto(page, "/study", "[data-create]"); settle(page, 800)
        nav(page, "/settings", "[data-clear-data]"); page.locator("[data-clear-data]").click(); settle(page, 600)
        empty_plan = (plan(page) is None) or (plan(page)["enabled"] is False and plan(page)["rules"] == [] and plan(page)["blocked"] == [])
        check("Data 6 · 'Clear my study & Focus data' asks first, then deletes this account's planner and Focus data from the phone and releases the blocker",
              "Clear study & Focus data?" in alerts(page) and sessions_of(page) == [] and not prefs_of(page).get("apps") and empty_plan and not would_block(page, FB), f"{native(page, 'plan')[:100]!r} {prefs_of(page)} {alerts(page)}")
        check("Data 7 · …and says so", any("deleted" in t.lower() and "phone" in t.lower() for t in toasts(page)), str(toasts(page)))
        ctx.close()

        # ---- damaged / newer data
        good = json.dumps({"v": 1, "sessions": [{"id": "ss-1", "title": "Kept", "subject": "Math", "notes": "", "date": TODAY, "start": 1200, "end": 1260, "days": [], "until": None, "skip": [], "done": [], "createdAt": NOW, "updatedAt": NOW}, {"id": "bad", "title": 5}]})
        for label, raw, expect in (("damaged text", "{not json", "were damaged"), ("data from a newer version", json.dumps({"v": 99, "sessions": []}), "newer version"), ("one damaged entry among good ones", good, "damaged entry was skipped")):
            ctx, page, errs = open_app("u1", native=True, focus={}, local={study_key("u1"): raw})
            goto(page, "/study", "[data-create]"); settle(page, 300)
            body_text = page.inner_text("body")
            check(f"Damaged · {label}: the planner opens with a clear notice instead of crashing", expect in body_text and not clean(errs), f"{body_text[:300]} {errs}")
            if label == "damaged text":
                check("Damaged · the unreadable text is kept as a backup copy on the phone, not thrown away", page.evaluate("(k) => localStorage.getItem(k)", study_key("u1") + ":bak") == raw)
            if label.startswith("data from"):
                check("Damaged · data from a newer app version is left exactly as it was", page.evaluate("(k) => localStorage.getItem(k)", study_key("u1")) == raw)
            if label.startswith("one damaged"):
                check("Damaged · the good session is still shown", page.locator(".sp-row:has-text('Kept')").count() == 1)
            ctx.close()

        # ---- offline, storage full
        ctx, page, errs = open_app("u1", native=True, focus={})
        goto(page, "/study", "[data-create]"); ctx.set_offline(True); page.evaluate("window.dispatchEvent(new Event('offline'))"); settle(page, 200)
        why = add_session(page, "Offline plan", "Physics", "22:00", "22:30")
        check("Offline 1 · the planner works without a connection: a session can be created and is saved on the phone", why is None and len(sessions_of(page)) == 1, str(why))
        ctx.set_offline(False)
        page.evaluate("() => { Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); }; }")
        add_session(page, "Cannot be saved", "Physics", "22:30", "23:00"); settle(page, 300)
        check("Storage 1 · if the phone's storage refuses the write, the screen says so honestly instead of pretending it was saved", "couldn't save your latest change" in page.inner_text("body"), page.inner_text("body")[:200])
        check("Safety · no runtime errors", not clean(errs), "; ".join(errs)[:300]); ctx.close()

    # ================================================================================================ 9 · TIME ZONE, TABLET, DARK, TOUCH TARGETS
    @part("layout")
    def layout():
        ctx, page, errs = basic()
        state = ctx.storage_state()
        hero = page.locator("[data-hero]").inner_text()
        ctx.close()
        ctx2, page2, errs2 = open_app("u1", focus={}, tz="Asia/Kolkata", state=state)
        goto(page2, "/study", ".sp-row")
        hero2 = page2.locator("[data-hero]").inner_text()
        check("Zone 1 · sessions are wall-clock times on the phone: the same plan seen from a phone in another time zone (30 min behind) counts down differently, and nothing else changes",
              "in 30 min" in hero and "in 1 h" in hero2 and "08:00 PM" in hero2 and "Algebra practice" in hero2, f"{hero!r} {hero2!r}")
        ctx2.close()
        ctx, page, errs = basic(width=1024, height=768)
        check("Tablet 1 · on a tablet the planner uses two columns and the navigation rail", page.locator("nav.rail").count() == 1 and page.locator(".cols").count() >= 1, f"{page.locator('nav.rail').count()} {page.locator('.cols').count()}")
        shot(page, "study-17-tablet")
        page.locator(".sp-row .sp-main").first.click(); dialog(page).wait_for(); shot(page, "study-18-tablet-sheet")
        ctx.close()
        ctx, page, errs = basic(dark=True)
        bg = page.evaluate("getComputedStyle(document.body).backgroundColor"); rowbg = page.evaluate("getComputedStyle(document.querySelector('.sp-row')).backgroundColor")
        lum = lambda c: sum(int(x) for x in re.findall(r"\d+", c)[:3]) / 3
        check("Dark 1 · in the dark theme the planner has dark surfaces (no white cards)", lum(bg) < 60 and lum(rowbg) < 120, f"{bg} {rowbg}")
        shot(page, "study-19-dark-day")
        seg(page, "Week"); shot(page, "study-20-dark-week")
        nav(page, "/settings", "[data-focus-card]"); shot(page, "study-21-dark-settings")
        ctx.close()
        ctx, page, errs = basic()
        small = []
        for sel in ("[data-create]", ".sp-check", ".sp-main", ".iconbtn", ".seg button", ".chips button"):
            for el in page.locator(sel).all():
                b = el.bounding_box()
                if b and (b["height"] < 36 or b["width"] < 36): small.append((sel, round(b["width"]), round(b["height"])))
        check("Touch 1 · the planner's buttons are comfortable to tap (none smaller than 36 px either way)", not small, str(small[:6]))
        nav(page, "/settings", "[data-focus-card]")
        master(page).scroll_into_view_if_needed(); sw = master(page).bounding_box(); cx, cy = sw["x"] + sw["width"] / 2, sw["y"] + sw["height"] / 2
        pts = [(cx - 22, cy - 22), (cx + 22, cy - 22), (cx - 22, cy + 22), (cx + 22, cy + 22), (cx, cy - 23), (cx, cy + 23)]
        hits = page.evaluate("(pts) => pts.map(([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && !!e.closest('button[role=switch][aria-label=\"Focus Mode\"]'); })", pts)
        check("Touch 2 · the Focus Mode switch can be hit anywhere in a 44 × 44 px area around it (the shared switch widens its touch area)", all(hits), f"{hits} {sw}")
        ctx.close()

    # ------------------------------------------------------------------------------------------------ run
    for name, fn in parts.items():
        if not only or only == name: fn()
