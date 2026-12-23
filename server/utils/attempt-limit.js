/**
 * A small counter for doors that are open to the whole internet: too many
 * tries in the window and the caller has to wait. Kept in memory, a restart
 * clears it, which is fine for slowing down guessing.
 */
const MAX_KEYS = 10_000;

export function attemptLimit({ max, windowMs, now = Date.now }) {
  const seen = new Map();
  const live = (key) => {
    const slot = seen.get(key);
    if (slot && slot.until > now()) return slot;
    seen.delete(key);
    return null;
  };
  return {
    /** Seconds to wait, or 0 when the caller may go on. */
    wait(key) {
      const slot = live(key);
      return slot && slot.count >= max ? Math.ceil((slot.until - now()) / 1000) : 0;
    },
    add(key) {
      const slot = live(key);
      if (slot) {
        slot.count += 1;
        return;
      }
      if (seen.size >= MAX_KEYS) {
        for (const k of [...seen.keys()]) live(k);
        if (seen.size >= MAX_KEYS) seen.delete(seen.keys().next().value);
      }
      seen.set(key, { count: 1, until: now() + windowMs });
    },
    clear(key) {
      seen.delete(key);
    },
  };
}

/** The visitor's address. Everything public comes in through Cloudflare. */
export function callerIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  return (typeof cf === 'string' && cf) || req.socket?.remoteAddress || 'unknown';
}
