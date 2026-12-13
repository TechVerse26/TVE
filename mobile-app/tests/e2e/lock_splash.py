"""Start-up splash + Fingerprint Unlock, driven in a real Chromium against the REAL app code.
Stand-ins (see build.mjs): the native biometric plugin is a scripted fake (window.__BIO__), the Capacitor App / SplashScreen / StatusBar
plugins record and replay events, and Firebase is the website's in-memory double. This proves the app's logic and screens; it does NOT prove
the real Android BiometricPrompt, the native splash or a physical sensor - those need a phone (see docs/BIOMETRIC.md)."""
import json, os, re, time

PW = "secret-pass"


def run(browser, h):
    BASE, SEED, user, check, db, ROOT = h["BASE"], h["SEED"], h["user"], h["check"], h["db"], h["ROOT"]
    U1 = ("u1", "s@x.com", "Rahim Uddin"); U2 = ("a1", "a@x.com", "Admin Anika")
    shots = os.environ.get("E2E_SHOTS")

    def shot(page, name, splash=False):
        if shots:
            if not splash and page.locator(".appsplash").count(): page.wait_for_selector(".appsplash", state="detached", timeout=8000)
            os.makedirs(shots, exist_ok=True); page.screenshot(path=os.path.join(shots, name + ".png"))

    def key(uid): return f"tve:bio:v1:{uid}"

    def open_native(who, bio=None, enabled=(), native=True, reduced=False, token="ok", mock=None, clock=False, dark=False, width=390, height=820):
        ctx = browser.new_context(viewport={"width": width, "height": height}, reduced_motion="reduce" if reduced else "no-preference", color_scheme="dark" if dark else "light")
        m = {"seed": SEED, "user": user(*who) if who else None}; m.update(mock or {})
        seed = "".join(f"localStorage.setItem({json.dumps(key(u))}, JSON.stringify({{v:1,on:true,at:1}}));" for u in enabled)
        tok = "async () => 'tok'" if token == "ok" else f"async () => {{ const e = new Error('x'); e.code = {json.dumps(token)}; throw e; }}"
        ctx.add_init_script(f"""
          window.__NATIVE__ = {str(native).lower()}; window.__BIO__ = {json.dumps(bio or {})}; window.__MOCK__ = {json.dumps(m)};
          if (window.__MOCK__.user) window.__MOCK__.user.getIdToken = {tok};
          if (!localStorage.getItem('__seeded')) {{ {seed} localStorage.setItem('__seeded', '1'); }}""")
        page = ctx.new_page(); errs = []
        page.on("pageerror", lambda e: errs.append(str(e)[:200]))
        page.on("console", lambda msg: errs.append(msg.text[:200]) if msg.type == "error" and "favicon" not in msg.text else None)
        if clock: page.clock.install()
        return ctx, page, errs

    def bio(page): return page.evaluate("window.__BIO__")
    def prompts(page): return page.evaluate("((window.__BIO__ || {}).prompts || []).length")
    def pref(page, uid): return page.evaluate("(k) => localStorage.getItem(k)", key(uid))
    def splash_gone(page): page.wait_for_selector(".appsplash", state="detached", timeout=8000)
    def home(page): page.wait_for_selector("text=Physics Live", timeout=10000)
    def fail_next(page, *codes): page.evaluate("(c) => { window.__BIO__.results = c; }", list(codes))
    def timer_secs(page):
        mm, ss = page.inner_text(".timer").strip().split(":")[-2:]
        return int(mm) * 60 + int(ss)
    def goto_settings(page):
        page.wait_for_selector("nav.bottombar button:has-text('Profile')"); page.click("nav.bottombar button:has-text('Profile')")
        page.locator("text=Settings").first.evaluate("el => el.click()"); page.wait_for_selector("text=Security & Authentication")   # JS click: in this stand-in layout the list row sits under the bottom bar

    # ================================================================================ START-UP SPLASH
    ctx, page, errs = open_native(U1)
    page.goto(BASE + "/"); page.wait_for_selector(".appsplash", state="attached", timeout=8000)
    early_status = page.evaluate("window.__STATUS__ || []")
    check("Splash 1 · first launch: the branded splash shows the official TVE logo and the app name",
          page.locator(".appsplash img.appsplash-logo").count() == 1 and (page.get_attribute(".appsplash img", "src") or "").endswith("logo-white.png") and "Tech Verse Exam" in page.inner_text(".appsplash"))
    check("Splash 2 · the status bar is left navy while the splash is up (no white flash on a light theme)", early_status == [], str(early_status))
    page.wait_for_timeout(450); shot(page, "01-splash-animating", splash=True)
    page.wait_for_function("(window.__SPLASH_HIDES__ || []).length >= 1", timeout=8000)
    check("Splash 3 · the native splash is handed over exactly once, after the first painted frame", page.evaluate("window.__SPLASH_HIDES__.length") == 1)
    home(page); splash_gone(page); shot(page, "02-home-after-splash")
    check("Splash 4 · signed-in restart: it leaves by itself and Home is shown (no lock, because the feature is off)", page.locator(".lockscreen").count() == 0 and page.locator("text=Physics Live").is_visible())
    check("Splash 5 · after it leaves, the status bar takes the theme's colour", len(page.evaluate("window.__STATUS__ || []")) >= 1)
    # internal navigation + app lifecycle never bring the splash back
    for tab in ("Exams", "Profile", "Home"):
        page.click(f"nav.bottombar button:has-text('{tab}')"); page.wait_for_timeout(250)
        assert page.locator(".appsplash").count() == 0
    page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: false })"); page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: true })"); page.wait_for_timeout(300)
    check("Splash 6 · moving between screens and the app going to the background and back never shows the splash again",
          page.locator(".appsplash").count() == 0 and page.evaluate("window.__SPLASH_HIDES__.length") == 1)
    check("Splash 7 · no biometric plugin call at all while the feature is off", page.evaluate("window.__BIO__.checks || 0") == 0 and prompts(page) == 0)
    check("Splash 8 · no runtime errors during start-up", not errs, "; ".join(errs)[:300]); ctx.close()

    ctx, page, errs = open_native(None)
    page.goto(BASE + "/"); page.wait_for_selector(".appsplash", state="attached"); splash_gone(page); page.wait_for_selector("text=Sign in", timeout=8000)
    check("Splash 9 · signed-out start-up: splash, then the sign-in screen — no lock, no biometric call",
          page.locator(".lockscreen").count() == 0 and (page.evaluate("window.__BIO__.checks || 0") == 0) and prompts(page) == 0)
    ctx.close()

    # reduced motion: no animation, no fade, a much shorter hold
    timings = {}
    for label, red in (("reduced", True), ("normal", False)):
        ctx, page, errs = open_native(U1, reduced=red)
        t0 = time.time(); page.goto(BASE + "/"); page.wait_for_selector(".appsplash", state="attached")
        anim = page.evaluate("getComputedStyle(document.querySelector('.appsplash-logo')).animationName")
        fade = page.evaluate("getComputedStyle(document.querySelector('.appsplash')).transitionDuration")
        splash_gone(page); timings[label] = (time.time() - t0, anim, fade); ctx.close()
    check("Splash 10 · reduced motion: no logo animation, no fade, and it leaves much sooner",
          timings["reduced"][1] == "none" and timings["reduced"][2] in ("0s", "") and timings["normal"][1] != "none" and timings["normal"][2] != "0s" and timings["reduced"][0] + 0.4 < timings["normal"][0],
          str(timings))

    # slow network: the session arrives after 2.2 s — the splash waits, then leaves at once
    ctx, page, errs = open_native(U1, mock={"authDelayMs": 2200})
    t0 = time.time(); page.goto(BASE + "/"); page.wait_for_selector(".appsplash", state="attached"); page.wait_for_timeout(1400)
    still_up = page.locator(".appsplash").count() == 1 and "leaving" not in (page.get_attribute(".appsplash", "class") or "") and page.locator("text=Physics Live").count() == 0
    home(page); splash_gone(page)
    check("Splash 11 · slow network: the splash stays until the saved session is known, then hands over to Home", still_up and time.time() - t0 >= 2.2)
    ctx.close()

    # authentication that never answers: the native splash is already gone, the person gets a message and a way out
    ctx, page, errs = open_native(U1, mock={"authNever": True}, clock=True)
    page.goto(BASE + "/"); page.wait_for_selector(".appsplash", state="attached"); page.wait_for_function("(window.__SPLASH_HIDES__ || []).length >= 1", timeout=8000)
    page.clock.fast_forward(7000); page.wait_for_selector("text=Still starting", timeout=5000)
    page.clock.fast_forward(6000); page.wait_for_selector(".appsplash button:has-text('Try again')", timeout=5000)
    check("Splash 12 · authentication never answers: native splash still handed over, 'still starting…' after 6 s, 'Try again' after 12 s",
          page.evaluate("window.__SPLASH_HIDES__.length") == 1 and page.locator(".lockscreen").count() == 0 and page.locator("text=Physics Live").count() == 0)
    ctx.close()

    # the safety net in the REAL index.html
    html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
    inline = re.search(r"<script>(.*?)</script>", html, re.S).group(1)
    ctx = browser.new_context(); page = ctx.new_page(); page.clock.install(); page.set_content('<div id="root"></div>')
    page.evaluate("window.Capacitor = { nativePromise: (...a) => { window.__NP__ = a; return Promise.resolve(); } }"); page.evaluate(inline); page.clock.fast_forward(16000)
    check("Splash 13 · if the app bundle never starts, index.html hides the native splash and shows 'couldn't start' + Try again",
          page.evaluate("JSON.stringify(window.__NP__)") == '["SplashScreen","hide",{}]' and "start" in page.inner_text("#root") and page.locator("#root button:has-text('Try again')").count() == 1)
    ctx.close()
    ctx = browser.new_context(); page = ctx.new_page(); page.clock.install(); page.set_content('<div id="root"><p>app</p></div>')
    page.evaluate("window.__TVE_BOOTED = true; window.Capacitor = { nativePromise: () => { window.__NP__ = 1; } }"); page.evaluate(inline); page.clock.fast_forward(16000)
    check("Splash 14 · …and does nothing at all when the app did start", page.evaluate("window.__NP__") is None and page.inner_text("#root") == "app")
    ctx.close()

    # ================================================================================ SETTINGS: SECURITY & AUTHENTICATION
    ctx, page, errs = open_native(U1)
    page.goto(BASE + "/settings"); page.wait_for_selector("text=Security & Authentication"); page.wait_for_selector("text=Fingerprint authentication is available.")
    t = page.inner_text("body"); sw = page.locator("button[role=switch][aria-label*=Fingerprint]")
    shot(page, "03-settings-security")
    check("Settings 1 · Security & Authentication shows Fingerprint Unlock, the switch (off) and the device information",
          "Fingerprint Unlock" in t and sw.get_attribute("aria-checked") == "false" and all(x in t for x in ("Fingerprint sensor", "Fingerprint saved on this phone", "Screen lock", "30 seconds", "Found", "Set")) and "Anyone whose fingerprint is saved" in t)
    sw.click(); page.wait_for_function("document.querySelector('button[role=switch][aria-label*=Fingerprint]').getAttribute('aria-checked') === 'true'", timeout=5000)
    saved = json.loads(pref(page, "u1") or "{}"); first = bio(page)["prompts"][0]
    check("Settings 2 · turning it on shows the native fingerprint prompt first, and only then saves the setting for THIS account",
          prompts(page) == 1 and first["androidTitle"] == "Turn on Fingerprint Unlock" and saved.get("on") is True and pref(page, "a1") is None)
    page.wait_for_timeout(200)
    check("Settings 3 · success is confirmed, and the screen the student is on is NOT locked underneath them",
          "Fingerprint authentication has been successfully enabled." in page.evaluate("window.__TOASTS__ || []") and page.locator(".lockscreen").count() == 0 and "Security & Authentication" in page.inner_text("body"))
    leaked = page.evaluate("Object.entries(localStorage).filter(([k, v]) => /tve:bio/.test(k)).map(([k, v]) => k + '=' + v).join('|')")
    check("Settings 4 · only a yes/no per account is stored — no password, no token", "password" not in leaked.lower() and "token" not in leaked.lower() and leaked.startswith("tve:bio:v1:u1="), leaked)
    ctx.close()

    for label, results, expect in (("wrong fingerprint", ["authenticationFailed"], "Fingerprint not recognised"), ("cancelled", ["userCancel"], "cancelled"), ("biometric lockout", ["biometryLockout"], "Too many attempts")):
        ctx, page, errs = open_native(U1, bio={"results": results})
        page.goto(BASE + "/settings"); page.wait_for_selector("text=Fingerprint authentication is available."); page.click("button[role=switch][aria-label*=Fingerprint]"); page.wait_for_selector(f"text={expect}", timeout=5000)
        check(f"Settings 5 · {label}: the feature stays OFF, nothing is saved, the reason is shown",
              page.get_attribute("button[role=switch][aria-label*=Fingerprint]", "aria-checked") == "false" and pref(page, "u1") is None and prompts(page) == 1)
        ctx.close()

    for label, b, expect in (("no fingerprint enrolled", {"available": False, "code": "biometryNotEnrolled"}, "No fingerprint has been enrolled"),
                             ("no biometric hardware", {"available": False, "code": "biometryNotAvailable"}, "Biometric hardware is unavailable on this device."),
                             ("no screen lock", {"available": False, "secure": False, "code": "biometryNotEnrolled"}, "Set a screen lock"),
                             ("only face unlock", {"strong": False}, "Only face or another lower-security unlock"),
                             ("plugin missing from the build", {"checkError": "UNIMPLEMENTED"}, "isn't available in this build")):
        ctx, page, errs = open_native(U1, bio=b)
        page.goto(BASE + "/settings"); page.wait_for_selector(f"text={expect}", timeout=6000); page.click("button[role=switch][aria-label*=Fingerprint]"); page.wait_for_timeout(300)
        check(f"Settings 6 · {label}: accurate message, the prompt is never shown, the switch stays off",
              prompts(page) == 0 and page.get_attribute("button[role=switch][aria-label*=Fingerprint]", "aria-checked") == "false" and pref(page, "u1") is None)
        if label == "no fingerprint enrolled": shot(page, "04-settings-not-enrolled")
        ctx.close()

    ctx, page, errs = open_native(U1, native=False)
    page.goto(BASE + "/settings"); page.wait_for_selector("text=Fingerprint Unlock works in the Android app only.")
    check("Settings 7 · in a browser / PWA the switch is disabled and says it needs the Android app (the plugin's web simulation is never used)",
          page.is_disabled("button[role=switch][aria-label*=Fingerprint]") and (page.evaluate("window.__BIO__.checks || 0") == 0)); ctx.close()

    ctx, page, errs = open_native(U1, enabled=["u1"])
    page.goto(BASE + "/"); home(page); goto_settings(page)
    on = page.get_attribute("button[role=switch][aria-label*=Fingerprint]", "aria-checked") == "true"; before = prompts(page)
    page.click("button[role=switch][aria-label*=Fingerprint]"); page.wait_for_function("document.querySelector('button[role=switch][aria-label*=Fingerprint]').getAttribute('aria-checked') === 'false'", timeout=5000)
    check("Settings 8 · turning it OFF always works and needs no fingerprint (a broken sensor can never trap the setting)", on and prompts(page) == before and pref(page, "u1") is None)
    page.goto(BASE + "/"); page.wait_for_selector(".appsplash", state="attached"); splash_gone(page); home(page)   # a restart of the app
    check("Settings 9 · after the next restart there is no lock", page.locator(".lockscreen").count() == 0); ctx.close()

    # ================================================================================ FINGERPRINT LOGIN EXPERIENCE
    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed"]}, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector(".lockscreen"); page.wait_for_function("((window.__BIO__ || {}).prompts || []).length >= 1", timeout=8000); splash_gone(page)
    page.wait_for_selector("text=Fingerprint not recognised", timeout=5000); shot(page, "05-lock-screen")
    t = page.inner_text(".lockscreen"); first = bio(page)["prompts"][0]
    check("Login 1 · restored session + Fingerprint Unlock on: the unlock screen (logo, fingerprint icon, Welcome Back, Unlock with Fingerprint) is shown",
          "Welcome Back" in t and "Unlock with Fingerprint" in t and page.locator(".lockscreen img[src$='logo-white.png']").count() >= 1 and page.locator(".lock-fp [data-icon=fingerPrint]").count() == 1)
    check("Login 2 · the system fingerprint dialog opens by itself, once, asks for a fingerprint only (strong biometry, no PIN fallback)",
          prompts(page) == 1 and first["androidTitle"] == "Unlock Tech Verse Exam" and first["cancelTitle"] == "Cancel" and first["androidBiometryStrength"] == 1 and first["allowDeviceCredential"] is False, json.dumps(first))
    check("Login 3 · while locked NO protected screen exists (no Home, no bottom navigation, nothing to inspect)",
          page.locator("text=Physics Live").count() == 0 and page.locator("nav.bottombar").count() == 0 and page.locator(".ion-page").count() == 0)
    check("Login 4 · an incorrect fingerprint keeps it locked and offers Try again + the password fallback",
          page.locator("button:has-text('Try again')").count() == 1 and page.locator("button:has-text('Use password instead')").count() == 1)
    page.click("button:has-text('Try again')"); home(page)
    check("Login 5 · after a successful fingerprint the lock disappears and the app opens on Home", page.locator(".lockscreen").count() == 0 and prompts(page) == 2 and page.locator("nav.bottombar").count() == 1)
    check("Login 6 · no runtime errors", not errs, "; ".join(errs)[:300]); ctx.close()

    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed", "authenticationFailed"]}, enabled=["u1"])
    page.goto(BASE + "/settings"); page.wait_for_selector(".lockscreen"); page.wait_for_selector("text=Fingerprint not recognised", timeout=8000)
    check("Login 7 · opening a protected address (here /settings) while locked shows only the lock screen",
          page.locator("text=Security & Authentication").count() == 0 and page.locator("text=Change password").count() == 0 and page.locator(".lockscreen").is_visible()); ctx.close()

    ctx, page, errs = open_native(U1, bio={"results": ["userCancel"]}, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector("text=Fingerprint check was cancelled.", timeout=8000)
    check("Login 8 · cancelling keeps it locked; retrying works", page.locator(".lockscreen").is_visible() and page.locator("text=Physics Live").count() == 0)
    page.click("button:has-text('Try again')"); home(page); ctx.close()

    ctx, page, errs = open_native(U1, bio={"results": ["biometryLockout"]}, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector("text=Too many attempts", timeout=8000)
    check("Login 9 · biometric lockout: explained, still locked, the password route is right there", page.locator("button:has-text('Use password instead')").is_visible() and page.locator("text=Physics Live").count() == 0); ctx.close()

    # no prompt loop: Android also reports "active" after dialogs that never left the app; only a real departure re-asks
    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed", "authenticationFailed"]}, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector("text=Fingerprint not recognised", timeout=8000); splash_gone(page)
    page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: true })"); page.wait_for_timeout(400)
    stray = prompts(page)
    page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: false })"); page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: true })"); page.wait_for_timeout(500)
    check("Login 18 · a stray 'active' event never re-prompts (no loop); coming back after really leaving asks once more, and it stays locked until it passes",
          stray == 1 and prompts(page) == 2 and page.locator(".lockscreen").is_visible() and page.locator("text=Physics Live").count() == 0, f"{stray} then {prompts(page)}"); ctx.close()

    # password fallback
    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed"]}, enabled=["u1"], mock={"reauthErrors": ["auth/wrong-password"]})
    page.goto(BASE + "/"); page.wait_for_selector("text=Fingerprint not recognised", timeout=8000); page.click("button:has-text('Use password instead')")
    page.fill("#lock-pw", "nope"); page.click("form button[type=submit]"); page.wait_for_selector("text=Incorrect password.", timeout=5000); shot(page, "06-lock-password")
    check("Login 10 · password fallback: a wrong password keeps it locked and says so", page.locator("text=Physics Live").count() == 0 and page.locator(".lockscreen").is_visible())
    page.fill("#lock-pw", PW); page.click("form button[type=submit]"); home(page)
    check("Login 11 · password fallback: the right password unlocks, the fingerprint setting is kept, nothing was signed out", page.locator(".lockscreen").count() == 0 and pref(page, "u1") is not None)
    ctx.close()

    ctx, page, errs = open_native(U1, bio={"available": False, "code": "biometryNotEnrolled", "results": ["biometryNotEnrolled"]}, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector("text=No fingerprint is saved on this phone any more", timeout=8000)
    check("Login 12 · the fingerprint was removed in device settings: no pointless retry, the password route leads", page.locator("button:has-text('Try again')").count() == 0 and page.locator("button:has-text('Use password instead')").is_visible())
    page.click("button:has-text('Use password instead')"); page.fill("#lock-pw", PW); page.click("form button[type=submit]"); home(page)
    check("Login 13 · …after the password the app opens and the dead setting is switched off (never locked out again)", pref(page, "u1") is None and page.locator(".lockscreen").count() == 0); ctx.close()

    ctx, page, errs = open_native(U1, bio={"checkError": "UNIMPLEMENTED", "results": ["UNIMPLEMENTED"]}, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector("text=can't run on this device", timeout=8000)
    page.click("button:has-text('Use password instead')"); page.fill("#lock-pw", PW); page.click("form button[type=submit]"); home(page)
    check("Login 14 · the plugin is missing: never permanently locked — the password opens the app", page.locator(".lockscreen").count() == 0); ctx.close()

    # Firebase session expired / revoked: a fingerprint can never override it
    ctx, page, errs = open_native(U1, enabled=["u1"], token="auth/user-token-expired")
    page.goto(BASE + "/"); page.wait_for_selector("text=Your session has expired. Please sign in again.", timeout=10000)
    check("Login 15 · expired Firebase session: the fingerprint matched but the app signs out and asks for the password again; no protected screen was shown",
          page.locator(".lockscreen").count() == 0 and page.locator("text=Physics Live").count() == 0 and page.locator("text=Sign in").count() >= 1 and pref(page, "u1") is not None)
    ctx.close()
    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed"]}, enabled=["u1"], mock={"reauthErrors": ["auth/user-disabled"]})
    page.goto(BASE + "/"); page.wait_for_selector("text=Fingerprint not recognised", timeout=8000); page.click("button:has-text('Use password instead')")
    page.fill("#lock-pw", PW); page.click("form button[type=submit]"); page.wait_for_selector("text=Your session has expired", timeout=8000)
    check("Login 16 · a disabled / revoked account found at the password check also ends the session", page.locator("text=Physics Live").count() == 0); ctx.close()

    # a session that is offline-unverifiable still opens (Firestore rules decide what the server allows)
    ctx, page, errs = open_native(U1, enabled=["u1"], token="auth/network-request-failed")
    page.goto(BASE + "/"); home(page)
    check("Login 17 · offline at unlock: a network error is not an invalid session — the student can still open the app", page.locator(".lockscreen").count() == 0); ctx.close()

    # account switching + sign-out
    ctx, page, errs = open_native(U2, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector(".appsplash", state="attached"); splash_gone(page); page.wait_for_timeout(400)
    check("Account 1 · Alice's setting never locks another account (Anika has it off)", page.locator(".lockscreen").count() == 0 and prompts(page) == 0); ctx.close()

    ctx, page, errs = open_native(None, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector("text=Sign in", timeout=8000); splash_gone(page)
    page.evaluate("""() => { const u = %s; u.getIdToken = async () => 'tok'; window.__MOCK__.user = u; window.__MOCK__.authCbs.forEach((cb) => cb(u)); }""" % json.dumps(user(*U1)))
    page.wait_for_selector("text=Physics Live", timeout=10000)
    check("Account 2 · signing in with the password is already strong: no fingerprint prompt on top, even though this account has the lock on", page.locator(".lockscreen").count() == 0 and prompts(page) == 0)
    page.evaluate("() => { window.__MOCK__.user = null; window.__MOCK__.authCbs.forEach((cb) => cb(null)); }"); page.wait_for_selector("text=Sign in", timeout=8000)
    page.evaluate("""() => { const u = %s; u.getIdToken = async () => 'tok'; window.__MOCK__.user = u; window.__MOCK__.authCbs.forEach((cb) => cb(u)); }""" % json.dumps(user(*U2)))
    page.wait_for_selector("nav.bottombar", timeout=10000); page.wait_for_timeout(300)
    check("Account 3 · sign out, then a different account signs in: nothing is inherited, no lock, no prompt", page.locator(".lockscreen").count() == 0 and prompts(page) == 0)
    ctx.close()

    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed"]}, enabled=["u1"])
    page.goto(BASE + "/"); page.wait_for_selector("text=Fingerprint not recognised", timeout=8000)
    page.click("button.link:has-text('Sign out')"); page.wait_for_selector("text=Sign out of this account?")
    check("Account 4 · Sign out is offered on the lock screen with an honest warning about unsent exams", "removed from this phone" in page.inner_text(".lockscreen"))
    page.click(".lock-card button.danger"); page.wait_for_selector("text=Sign in", timeout=8000)
    check("Account 5 · signing out from the lock screen leaves the lock and shows the sign-in screen", page.locator(".lockscreen").count() == 0 and page.locator("text=Physics Live").count() == 0); ctx.close()

    # Android Back on the lock screen
    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed"]}, enabled=["u1"])
    page.goto(BASE + "/exams"); page.wait_for_selector("text=Fingerprint not recognised", timeout=8000); url = page.url
    page.evaluate("""() => { window.__H = []; document.dispatchEvent(new CustomEvent('ionBackButton', { detail: { register: (p, f) => window.__H.push({ p, f }) } })); window.__H.sort((a, b) => b.p - a.p)[0].f(); }""")
    page.wait_for_timeout(200)
    check("Back button · on the lock screen Android Back minimises the app and never walks through the hidden screens", page.evaluate("window.__MINIMIZED__") == 1 and page.url == url and page.locator(".lockscreen").is_visible()); ctx.close()

    # ================================================================================ BACKGROUND / FOREGROUND
    ctx, page, errs = open_native(U1, enabled=["u1"], clock=True)
    page.goto(BASE + "/"); home(page); splash_gone(page)
    page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: false })"); page.wait_for_selector(".lockcover", state="attached", timeout=3000)
    covered = page.locator(".lockcover").count() == 1 and page.locator(".lockscreen").count() == 0
    page.clock.fast_forward(10_000); page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: true })"); page.wait_for_timeout(300)
    check("Lifecycle 1 · leaving the app covers the screens at once; a short trip (10 s) just removes the cover — no new prompt",
          covered and page.locator(".lockcover").count() == 0 and page.locator(".lockscreen").count() == 0 and prompts(page) == 1)
    fail_next(page, "authenticationFailed")
    page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: false })"); page.clock.fast_forward(31_000); page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: true })")
    page.wait_for_selector(".lockscreen", timeout=5000); page.wait_for_selector("text=Fingerprint not recognised", timeout=5000)
    app = page.locator("#ionapp")
    check("Lifecycle 2 · away 31 s → locked on return; the screens stay mounted but hidden and inert (nothing to see, tap or read aloud)",
          app.get_attribute("data-locked") == "true" and app.get_attribute("inert") is not None and app.get_attribute("aria-hidden") == "true" and page.locator("text=Physics Live").count() == 1 and not page.locator("text=Physics Live").is_visible())
    shot(page, "07-lock-after-background")
    page.click("button:has-text('Try again')"); page.wait_for_selector(".lockscreen", state="detached", timeout=5000)
    check("Lifecycle 3 · fingerprint again → the same screens are back, nothing was rebuilt", page.locator("text=Physics Live").is_visible() and app.get_attribute("data-locked") is None and app.get_attribute("inert") is None)
    page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: false })"); page.wait_for_selector(".lockcover", state="attached", timeout=3000)
    page.wait_for_timeout(150)  # real time: lets React run the effect that arms the 3 s safety timer BEFORE the fake clock jumps (without this the test raced the app)
    page.clock.fast_forward(3_500); page.wait_for_timeout(200)
    check("Lifecycle 4 · even if the 'back in front' event is missed, the cover can never get stuck", page.locator(".lockcover").count() == 0 and page.locator(".lockscreen").count() == 0)
    check("Lifecycle 5 · no runtime errors", not errs, "; ".join(errs)[:300]); ctx.close()

    # an exam in progress must survive a lock untouched
    ctx, page, errs = open_native(U1, enabled=["u1"], clock=True)
    page.goto(BASE + "/exams/p1/play"); page.wait_for_selector("button:has-text('Start exam')", timeout=10000); splash_gone(page)
    page.click("button:has-text('Start exam')"); page.wait_for_selector(".qtext"); page.click("button.option:has-text('4')")
    page.wait_for_function("Object.keys(localStorage).some(k => k.startsWith('tvexam:s1:'))", timeout=5000)
    skey = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('tvexam:s1:'))[0]"); saved_before = page.evaluate("(k) => localStorage.getItem(k)", skey)
    left_before = timer_secs(page); results_before = sorted(k for k in page.evaluate("[...window.__MOCK__.db.keys()]") if k.startswith(("results", "userResults", "attempts")))
    fail_next(page, "authenticationFailed")
    page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: false })"); page.clock.fast_forward(40_000); page.evaluate("window.__APP_EMIT__('appStateChange', { isActive: true })")
    page.wait_for_selector(".lockscreen"); page.wait_for_selector("text=Fingerprint not recognised", timeout=5000)
    hidden = page.locator(".qtext").count() == 1 and not page.locator(".qtext").is_visible()
    # The exam's own autosave rewrites the attempt when the app goes to the background (fresh savedAt + checksum). That is existing,
    # intended behaviour (it also refreshes the per-question time spent); what must not change is the attempt itself: its answers, locks, current question, deadline and attempt id.
    def attempt_core(raw):
        d = json.loads(raw)
        for bookkeeping in ("savedAt", "sig", "times"): d.pop(bookkeeping, None)   # `times` = seconds spent per question, refreshed by that same save
        return d
    saved_after = page.evaluate("(k) => localStorage.getItem(k)", skey)
    a_before, a_after = attempt_core(saved_before), attempt_core(saved_after)
    same_saved = a_before == a_after
    changed = {k: (str(a_before.get(k))[:80], str(a_after.get(k))[:80]) for k in set(a_before) | set(a_after) if a_before.get(k) != a_after.get(k)}
    page.click("button:has-text('Try again')"); page.wait_for_selector(".lockscreen", state="detached", timeout=5000)
    left_after = timer_secs(page); results_after = sorted(k for k in page.evaluate("[...window.__MOCK__.db.keys()]") if k.startswith(("results", "userResults", "attempts")))
    check("Exam 1 · locked mid-exam: the question is hidden behind the lock, and the saved attempt (answers, locks, question, deadline, attempt id) is unchanged",
          hidden and same_saved, f"hidden={hidden} changed={changed}")
    check("Exam 2 · after unlocking: same question, the locked answer is still selected, still on the exam URL, nothing submitted or duplicated",
          page.locator(".qtext").is_visible() and "2+2" in page.inner_text(".qtext") and page.locator("button.option[aria-checked=true]").count() == 1 and page.url.endswith("/exams/p1/play") and results_before == results_after, f"{results_before} {results_after}")
    check("Exam 3 · the countdown kept its own rules: it ran on through the lock (about 40 s less), it was not paused or reset", 30 <= left_before - left_after <= 55, f"{left_before} -> {left_after}")
    check("Exam 4 · no runtime errors", not errs, "; ".join(errs)[:300]); ctx.close()


    # ================================================================================ AUDIT: native listeners are not leaked
    # The real bridge answers addListener() a moment later; an effect that re-runs in that moment used to leave the old listener alive.
    ctx, page, errs = open_native(U1, native=False)
    ctx.add_init_script("window.__APP_DELAY__ = 60;")
    page.goto(BASE + "/"); home(page); splash_gone(page)
    for tab in ("Exams", "Profile", "Home", "Exams", "Home", "Profile", "Home"): page.click(f"nav.bottombar button:has-text('{tab}')")
    page.wait_for_timeout(500)
    n = page.evaluate("((window.__APPL__ || {}).appUrlOpen || new Set()).size")
    check("Audit 1 · deep links: quick navigation never leaves duplicate native listeners behind (exactly one)", n == 1, str(n)); ctx.close()

    ctx, page, errs = open_native(U1, native=False)
    ctx.add_init_script("window.__APP_DELAY__ = 60;")
    page.goto(BASE + "/exams/p1/play"); page.wait_for_selector("button:has-text('Start exam')", timeout=10000); splash_gone(page)
    page.click("button:has-text('Start exam')"); page.wait_for_selector(".qtext")
    page.click("button.option >> nth=1")                                    # answer 1 (the option then locks)
    for _ in range(3): page.click("button[aria-label='Next question']"); page.click("button[aria-label='Previous question']")   # the question changes → the autosave effect re-runs
    page.click("button[aria-label='Next question']"); page.click("button.option >> nth=0")                                   # answer 2
    page.click("button[aria-label='Next question']"); page.click("button.option >> nth=2")                                   # answer 3
    page.wait_for_timeout(500)
    n = page.evaluate("((window.__APPL__ || {}).appStateChange || new Set()).size")
    check("Audit 2 · exam autosave-on-background: answering repeatedly keeps one listener for the exam (plus the lock's own and the study planner's), no stale copies", n == 3, str(n)); ctx.close()

    # dark theme: the lock screen and the card stay readable (visual check via E2E_SHOTS)
    ctx, page, errs = open_native(U1, bio={"results": ["authenticationFailed"]}, enabled=["u1"], dark=True)
    page.goto(BASE + "/"); page.wait_for_selector("text=Fingerprint not recognised", timeout=8000); shot(page, "08-lock-dark")
    check("Theme · dark theme: the lock screen renders", page.locator(".lockscreen").is_visible()); ctx.close()
