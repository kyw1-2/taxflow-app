/** Share the in-flight read. Keep a good release corpus for this process, but retry
 * missing or temporarily unreadable files after a short quiet period. */
export function corpusLoader<T>(read: () => Promise<T>, now = Date.now, retryMs = 30_000) {
  let cache: Promise<T | null> | undefined;
  let retryAfter = 0;
  return (): Promise<T | null> => {
    if (cache) return cache;
    if (now() < retryAfter) return Promise.resolve(null);
    cache = Promise.resolve().then(read).catch(() => {
      cache = undefined;
      retryAfter = now() + retryMs;
      return null;
    });
    return cache;
  };
}
