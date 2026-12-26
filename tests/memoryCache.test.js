import { createTimedCache } from "../web/src/lib/memoryCache.js";

describe("timed cache", () => {
  test("second read inside the ttl does not call the loader again", async () => {
    let clock = 0;
    let loads = 0;
    const cache = createTimedCache({ ttlMs: 1000, now: () => clock });
    const loader = async () => { loads += 1; return "feed page"; };
    expect(await cache.getOrLoad("feed", loader)).toBe("feed page");
    clock = 500;
    expect(await cache.getOrLoad("feed", loader)).toBe("feed page");
    expect(loads).toBe(1);
    clock = 1501;
    await cache.getOrLoad("feed", loader);
    expect(loads).toBe(2);
  });

  test("callers missing at the same time share one load", async () => {
    let loads = 0;
    const cache = createTimedCache({ ttlMs: 1000 });
    const slowLoader = () => new Promise((resolve) => { loads += 1; setTimeout(() => resolve([1, 2]), 20); });
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => cache.getOrLoad("search:mars", slowLoader)));
    expect(loads).toBe(1);
    expect(results.every((result) => result.length === 2)).toBe(true);
    expect(cache.stats()).toEqual({ hits: 4, misses: 1, size: 1 });
  });

  test("a failed load is not cached", async () => {
    const cache = createTimedCache({ ttlMs: 1000 });
    await expect(cache.getOrLoad("feed", async () => { throw new Error("429"); })).rejects.toThrow("429");
    expect(await cache.getOrLoad("feed", async () => "ok")).toBe("ok");
  });

  test("oldest entry goes first when the cache is full", async () => {
    const cache = createTimedCache({ ttlMs: 1000, maxEntries: 2 });
    await cache.getOrLoad("a", async () => 1);
    await cache.getOrLoad("b", async () => 2);
    await cache.getOrLoad("c", async () => 3);
    expect(cache.stats().size).toBe(2);
  });
});
