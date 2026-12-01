import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../core/firebase";
import { ensureUserDoc, getUserProfile } from "../core/repo/users";
import { setActor } from "../core/admin/data";
import { normalizeRole, roleCan } from "../core/shared";
import { syncServerTime } from "../core/time";
import { resumePush } from "../core/push";
import type { Profile } from "../core/types";
import type { SignInKind } from "../core/biometric-lock";

/** `signInKind`: "restored" = Firebase brought back the saved session at start-up, "interactive" = the person just signed in with their password. */
interface AuthState { ready: boolean; user: User | null; signInKind: SignInKind | null; profile: Profile | null; isAdmin: boolean; role: string; can: (perm: string) => boolean; refreshProfile: () => Promise<void> }
const Ctx = createContext<AuthState>({ ready: false, user: null, signInKind: null, profile: null, isAdmin: false, role: "viewer", can: () => false, refreshProfile: async () => {} });
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signInKind, setSignInKind] = useState<SignInKind | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [role, setRole] = useState("viewer");

  // `stale()` is true once the account changed (sign-out, another sign-in) while this load was still running — a late answer for the
  // previous account must never overwrite the state of the current one.
  const loadProfile = useCallback(async (u: User, force = true, stale: () => boolean = () => false) => {
    let p = await getUserProfile(u.uid, { force }).catch(() => null);
    if (stale()) return;
    if (!p) { try { await ensureUserDoc(u); p = await getUserProfile(u.uid, { force: true }); } catch { /* offline: try again next time */ } if (stale()) return; }
    setProfile(p);
    let r = "viewer";
    if (p?.isAdmin) {
      // Same rule as the website: an admin with no adminRoles document is a Super Admin.
      try { const s = await getDoc(doc(db, "adminRoles", u.uid)); r = s.exists() ? normalizeRole((s.data() as any).role) : "super"; } catch { r = "viewer"; }
      if (stale()) return;
      setActor({ uid: u.uid, name: p.displayName || u.displayName || "", email: u.email || "", role: r });
    } else setActor(null);
    setRole(r);
  }, []);

  useEffect(() => {
    let emissions = 0;                                   // the FIRST answer of the run is the restored session; any later sign-in is interactive
    let known: { uid: string; kind: SignInKind } | null = null;
    let seq = 0;
    return onAuthStateChanged(auth, async (u) => {
      const mine = ++seq;
      const first = emissions++ === 0;
      if (!u) { known = null; setUser(null); setSignInKind(null); setProfile(null); setRole("viewer"); setActor(null); setReady(true); return; }
      if (!known || known.uid !== u.uid) known = { uid: u.uid, kind: first ? "restored" : "interactive" };
      setUser(u); setSignInKind(known.kind);
      await loadProfile(u, true, () => mine !== seq);
      if (mine !== seq) return;                          // a newer sign-in / sign-out took over; it finishes the job
      setReady(true);
      void syncServerTime();
      void resumePush();
    });
  }, [loadProfile]);

  const value = useMemo<AuthState>(() => ({
    ready, user, signInKind, profile, role, isAdmin: !!profile?.isAdmin,
    can: (perm) => !!profile?.isAdmin && roleCan(role, perm),
    refreshProfile: async () => { const cu = auth.currentUser; if (cu) await loadProfile(cu, true, () => auth.currentUser?.uid !== cu.uid); },
  }), [ready, user, signInKind, profile, role, loadProfile]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
