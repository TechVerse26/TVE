// A tapped notification can arrive before any screen exists to open it — for example on a cold start that is still behind the
// fingerprint lock. The route is kept (only the latest one) and handed over the moment a handler registers; never dropped, never twice.
export interface RouteInbox { deliver(route: string): void; setHandler(handler: ((route: string) => void) | null): void }

export function createRouteInbox(): RouteInbox {
  let handler: ((route: string) => void) | null = null;
  let pending: string | null = null;
  return {
    deliver(route) { if (handler) handler(route); else pending = route; },
    setHandler(next) {
      handler = next;
      if (next && pending !== null) { const route = pending; pending = null; next(route); }
    },
  };
}
