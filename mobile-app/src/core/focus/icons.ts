// A small in-memory cache of app icons (data: URLs), so reopening the app picker doesn't ask the phone for the same icons again.
// Oldest-used icons go first when it is full. Nothing is stored on disk.

export interface IconCache {
  get(pkg: string): string | undefined;
  has(pkg: string): boolean;
  set(pkg: string, dataUrl: string): void;
  size(): number;
  clear(): void;
}

export function createIconCache(limit = 400): IconCache {
  const map = new Map<string, string>();
  return {
    get(pkg) {
      const v = map.get(pkg);
      if (v !== undefined) { map.delete(pkg); map.set(pkg, v); }   // most recently used goes last
      return v;
    },
    has: (pkg) => map.has(pkg),
    set(pkg, dataUrl) {
      map.delete(pkg); map.set(pkg, dataUrl);
      while (map.size > limit) { const oldest = map.keys().next().value; if (oldest === undefined) break; map.delete(oldest); }
    },
    size: () => map.size,
    clear: () => map.clear(),
  };
}

export const iconCache: IconCache = createIconCache();
