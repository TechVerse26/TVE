import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/** The animated splash is shown ONCE per launch. `done` only ever goes false → true, so moving between screens can never bring it back. */
interface StartupState { done: boolean; finish: () => void }
const Ctx = createContext<StartupState>({ done: true, finish: () => {} });
export const useStartup = () => useContext(Ctx);

export function StartupProvider({ children }: { children: ReactNode }) {
  const [done, setDone] = useState(false);
  const finish = useCallback(() => setDone(true), []);
  const value = useMemo(() => ({ done, finish }), [done, finish]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
