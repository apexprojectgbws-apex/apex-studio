// Stops password guessing: after too many wrong tries from one address, further tries are refused for a while
// (even a correct password), then the counter forgets. Memory only; a restart clears it.
export function createThrottle({ max = 8, windowMs = 10 * 60 * 1000, maxKeys = 2000 } = {}) {
  const failures = new Map(); // key -> { count, first }
  const prune = (now) => {
    for (const [key, entry] of failures) if (now - entry.first >= windowMs) failures.delete(key);
    while (failures.size > maxKeys) failures.delete(failures.keys().next().value);
  };
  return {
    // { blocked, retryAfterSec }
    check(key, now = Date.now()) {
      const entry = failures.get(key);
      if (!entry || now - entry.first >= windowMs) return { blocked: false, retryAfterSec: 0 };
      return entry.count >= max ? { blocked: true, retryAfterSec: Math.max(1, Math.ceil((entry.first + windowMs - now) / 1000)) } : { blocked: false, retryAfterSec: 0 };
    },
    fail(key, now = Date.now()) {
      prune(now);
      const entry = failures.get(key);
      if (!entry || now - entry.first >= windowMs) failures.set(key, { count: 1, first: now });
      else entry.count += 1;
    },
    clear(key) { failures.delete(key); },
  };
}
