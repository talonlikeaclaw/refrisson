export type Lock = <T>(fn: () => Promise<T> | T) => Promise<T>;

export function createMutex(): Lock {
  let tail: Promise<void> = Promise.resolve();
  return async <T>(fn: () => Promise<T> | T): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

export type KeyedLock<K extends string> = <T>(key: K, fn: () => Promise<T> | T) => Promise<T>;

export function createKeyedMutex<K extends string>(): KeyedLock<K> {
  const tails = new Map<K, Promise<void>>();
  return async <T>(key: K, fn: () => Promise<T> | T): Promise<T> => {
    const previous = tails.get(key) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    try {
      return await run;
    } finally {
      if (tails.get(key) === tail) tails.delete(key);
    }
  };
}
