// small time-limited cache kept in memory on each function instance
// every Flex instance has its own copy, so this only trims repeat reads, it is not shared state

/**
 * Makes a cache whose entries expire after ttlMs. Callers asking for the same missing key
 * at the same time share one load, so a burst turns into a single Cosmos query.
 */
export function createTimedCache({ ttlMs, maxEntries = 200, now = () => Date.now() }) {
  const entries = new Map();
  const loading = new Map();
  let hits = 0;
  let misses = 0;

  function readFresh(key) {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (now() - entry.storedAt > ttlMs) {
      entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  async function getOrLoad(key, loader) {
    const cached = readFresh(key);
    if (cached !== undefined) {
      hits += 1;
      return cached;
    }
    // someone else is already loading this key, wait for theirs
    if (loading.has(key)) {
      hits += 1;
      return loading.get(key);
    }
    misses += 1;
    const pending = loader()
      .then((value) => {
        // Map keeps insertion order, so the first key is the oldest one
        if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
        entries.set(key, { value, storedAt: now() });
        return value;
      })
      .finally(() => loading.delete(key));
    loading.set(key, pending);
    return pending;
  }

  return { getOrLoad, stats: () => ({ hits, misses, size: entries.size }) };
}
