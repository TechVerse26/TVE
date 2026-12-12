import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { appsOutline, checkmark } from "ionicons/icons";
import { Banner, Btn, Chips, Empty, ErrorBox, Ico, SearchBox, Sheet, Skeleton } from "../kit";
import { useStudy } from "../../state/study";
import { ICONS_PER_CALL, focusNative, type AppListResult } from "../../core/focus/native";
import {
  FILTER_LABELS, FILTER_ORDER, MAX_BLOCKED_APPS, countByFilter, displayName, filterApps, selectableApps, type AppFilter, type BlockedApp, type InstalledApp,
} from "../../core/focus/apps";
import { iconCache } from "../../core/focus/icons";

const PAGE = 40;      // apps drawn (and icons asked for) at a time — long lists stay quick
const letter = (a: { label: string; packageName: string }) => (displayName(a).match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();

/** The app's real icon when the phone has given it, otherwise its first letter. */
export function AppIcon({ app, icons }: { app: { label: string; packageName: string }; icons: Readonly<Record<string, string>> }) {
  const url = icons[app.packageName];
  return <span className="fa-icon" aria-hidden="true">{url ? <img src={url} alt="" loading="lazy" /> : letter(app)}</span>;
}

/** Fetches icons for the given apps (not yet known) in groups of at most ICONS_PER_CALL, and reports them as they arrive. */
export function useAppIcons(packages: readonly string[]): Record<string, string> {
  const [icons, setIcons] = useState<Record<string, string>>(() => Object.fromEntries(packages.flatMap((p) => { const u = iconCache.get(p); return u ? [[p, u]] : []; })));
  const asked = useRef(new Set<string>());
  const key = packages.join("|");
  useEffect(() => {
    const wanted = packages.filter((p) => !asked.current.has(p));
    if (!wanted.length || !focusNative.isAvailable()) return;
    let live = true;
    const fromCache: Record<string, string> = {};
    const missing: string[] = [];
    for (const p of wanted) { const u = iconCache.get(p); if (u) fromCache[p] = u; else missing.push(p); }
    if (Object.keys(fromCache).length) setIcons((cur) => ({ ...cur, ...fromCache }));
    wanted.forEach((p) => asked.current.add(p));
    void (async () => {
      for (let i = 0; i < missing.length && live; i += ICONS_PER_CALL) {
        const got = await focusNative.icons(missing.slice(i, i + ICONS_PER_CALL));
        for (const [p, u] of Object.entries(got)) iconCache.set(p, u);
        if (live && Object.keys(got).length) setIcons((cur) => ({ ...cur, ...got }));
      }
    })();
    return () => { live = false; wanted.forEach((p) => { if (!iconCache.has(p)) asked.current.delete(p); }); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return icons;
}

/**
 * "Choose apps to block": the apps really installed on this phone (names, icons, package IDs from Android — never a built-in list),
 * with search, category filters, Select all / Clear, and automatic saving. Apps that must never be blocked are not listed.
 */
export default function FocusAppPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const study = useStudy();
  const [state, setState] = useState<{ phase: "loading" } | { phase: "ready"; installed: InstalledApp[]; extra: string[] } | { phase: "unavailable" } | { phase: "failed" }>({ phase: "loading" });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AppFilter>("all");
  const [shown, setShown] = useState(PAGE);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setState({ phase: "loading" });
    const r: AppListResult = await focusNative.listApps();
    if (!r.ok) { setState({ phase: r.reason === "unavailable" ? "unavailable" : "failed" }); return; }
    const extra = [...(r.ownPackage ? [r.ownPackage] : []), ...r.protectedExtra];
    setState({ phase: "ready", installed: selectableApps(r.apps, extra), extra });
  }, []);
  useEffect(() => { if (open) { setQuery(""); setFilter("all"); setShown(PAGE); setNote(""); void load(); } }, [open, load]);

  const chosen = study.prefs.apps;
  const selected = useMemo(() => new Set(chosen.map((a) => a.packageName)), [chosen]);
  const installed = state.phase === "ready" ? state.installed : [];
  const extra = state.phase === "ready" ? state.extra : [];

  // Apps that were chosen earlier but are not on the phone any more stay visible (so they can be removed).
  const missing = useMemo<InstalledApp[]>(() => {
    if (state.phase !== "ready") return [];
    const have = new Set(installed.map((a) => a.packageName));
    return chosen.filter((a) => !have.has(a.packageName)).map((a) => ({ packageName: a.packageName, label: a.label, category: "undefined", system: false, blockable: true }));
  }, [state.phase, installed, chosen]);
  const all = useMemo(() => [...missing, ...installed], [missing, installed]);          // (a stale choice goes first, not at the far end of a long list, so it is easy to find and remove)
  const missingSet = useMemo(() => new Set(missing.map((a) => a.packageName)), [missing]);

  const counts = useMemo(() => countByFilter(all, selected), [all, selected]);
  const list = useMemo(() => filterApps(all, { query, filter, selected }), [all, query, filter, selected]);
  const page = list.slice(0, shown);
  const icons = useAppIcons(useMemo(() => page.filter((a) => !missingSet.has(a.packageName)).map((a) => a.packageName), [page, missingSet]));
  const narrowed = query.trim() !== "" || filter !== "all";

  const save = (apps: readonly BlockedApp[]) => {
    study.setBlockedApps(apps, extra);
    if (apps.length >= MAX_BLOCKED_APPS) setNote(`You can block up to ${MAX_BLOCKED_APPS} apps.`); else setNote("");
  };
  const toggle = (a: InstalledApp) => {
    save(selected.has(a.packageName) ? chosen.filter((c) => c.packageName !== a.packageName) : [...chosen, { packageName: a.packageName, label: displayName(a) }]);
  };
  const selectShown = () => {
    const add = list.filter((a) => !selected.has(a.packageName) && !missingSet.has(a.packageName)).map((a) => ({ packageName: a.packageName, label: displayName(a) }));
    save([...chosen, ...add]);
  };
  const clearShown = () => { const drop = new Set(list.map((a) => a.packageName)); save(chosen.filter((c) => !drop.has(c.packageName))); };
  const selectedShown = list.filter((a) => selected.has(a.packageName)).length;

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {      // draw the next group of apps when the end of the list scrolls into view
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setShown((n) => n + PAGE); }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [page.length, list.length]);

  return (
    <Sheet open={open} onClose={onClose} title="Choose apps to block" tall>
      <p className="small muted">Pick the apps that distract you. They are blocked only while a study session is running, and only if Focus Mode is on.</p>

      {state.phase === "loading" && <div className="stack-s" aria-busy="true" data-picker="loading">{Array.from({ length: 6 }, (_, i) => <div className="row" key={i}><Skeleton h={40} w={40} /><div className="grow stack-s"><Skeleton h={14} w="55%" /><Skeleton h={11} w="75%" /></div></div>)}</div>}
      {state.phase === "unavailable" && <Empty icon={appsOutline} title="Installed apps can't be listed here" text="The list of apps on your phone is only available in the Android app." />}
      {state.phase === "failed" && <ErrorBox text="Couldn't read the apps installed on this phone. Try again." onRetry={() => void load()} />}

      {state.phase === "ready" && (
        <>
          <SearchBox value={query} onChange={(v) => { setQuery(v); setShown(PAGE); }} placeholder="Search apps" />
          <Chips<AppFilter>
            options={FILTER_ORDER.filter((f) => f === "all" || f === "selected" || counts[f] > 0).map((f) => ({ id: f, label: `${FILTER_LABELS[f]} (${counts[f]})` }))}
            value={filter} onChange={(f) => { setFilter(f); setShown(PAGE); }}
          />
          <div className="row-s wrap">
            <Btn kind="soft" className="small" onClick={selectShown} disabled={list.length === 0 || list.every((a) => selected.has(a.packageName) || missingSet.has(a.packageName))} data-select-all>{narrowed ? "Select all shown" : "Select all"}</Btn>
            <Btn kind="ghost" className="small" onClick={clearShown} disabled={selectedShown === 0} data-clear>{narrowed ? "Clear shown" : "Clear"}</Btn>
            <span className="small muted grow" style={{ textAlign: "right" }} aria-live="polite" data-selected-count>{chosen.length} selected</span>
          </div>
          {note && <Banner tone="warn">{note}</Banner>}

          {all.length === 0 && <Empty icon={appsOutline} title="No apps found" text="The phone did not report any apps that can be blocked." />}
          {all.length > 0 && list.length === 0 && <Empty icon={appsOutline} title="No matching apps" text={filter === "selected" ? "You haven't selected any apps yet." : "Try a different search or filter."} />}
          <div className="fa-list" role="group" aria-label="Installed apps">
            {page.map((a) => {
              const on = selected.has(a.packageName);
              return (
                <button key={a.packageName} type="button" role="checkbox" aria-checked={on} className={`fa-row ${on ? "on" : ""}`} data-pkg={a.packageName} onClick={() => toggle(a)}>
                  <AppIcon app={a} icons={icons} />
                  <span className="fa-text"><span className="fa-name">{displayName(a)}</span><span className="fa-pkg">{missingSet.has(a.packageName) ? "Not installed on this phone · " : ""}{a.packageName}</span></span>
                  <span className="fa-tick" aria-hidden="true"><Ico n={checkmark} /></span>
                </button>
              );
            })}
          </div>
          {page.length < list.length && <div ref={sentinel}><Btn kind="ghost" block onClick={() => setShown(shown + PAGE)} data-more>Show more apps ({list.length - page.length} left)</Btn></div>}
          <p className="tiny muted">Apps that can never be blocked — Phone, Settings, your home screen, keyboards and Tech Verse Exam itself — are not listed.</p>
        </>
      )}

      <div className="fa-bar">
        <p className="tiny muted center" aria-live="polite">Your choices are saved automatically.</p>
        <Btn block onClick={onClose} data-done>Done</Btn>
      </div>
    </Sheet>
  );
}
