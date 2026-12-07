// SongSelect search results seen this session. Every search is a real
// request, so flicking between rows shouldn't search again, and the same
// page is never requested twice at once (StrictMode runs effects twice).
import { api, type SearchItem } from "./api";

export interface Results {
  items: SearchItem[];
  total: number;
  page: number;
}

const cache = new Map<string, Results>();
const inFlight = new Map<string, Promise<Results>>();

export const cacheKey = (q: string) => q.trim().toLowerCase();

export const searchCache = {
  get: (q: string) => cache.get(cacheKey(q)),

  /** Fetch a page and append it to what's cached for the query. */
  fetch(q: string, page: number): Promise<Results> {
    const k = cacheKey(q);
    const id = `${k}\n${page}`;
    const pending = inFlight.get(id);
    if (pending) return pending;
    const p = api
      .searchSongs(q.trim(), page)
      .then((res) => {
        const prev = cache.get(k);
        const next: Results = {
          items:
            page === 1 || !prev ? res.items : [...prev.items, ...res.items],
          total: res.numResults,
          page,
        };
        cache.set(k, next);
        return next;
      })
      .finally(() => inFlight.delete(id));
    inFlight.set(id, p);
    return p;
  },

  clear: () => cache.clear(),
};
