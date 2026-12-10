/**
 * Unsaved edits across the editors. Each open editor registers how to write
 * its pending changes; closing the window, taking a version snapshot or
 * restoring one first writes them all, so the last seconds of work are never lost.
 */
import { useEffect, useRef } from "react";

type Flush = () => Promise<unknown> | unknown;
const flushers = new Set<Flush>();

/** Writes every editor's pending changes. Never throws: each editor reports its own errors. */
export async function flushAll(): Promise<void> {
  await Promise.all([...flushers].map((f) => Promise.resolve().then(f).catch(() => {})));
}

/** Registers this editor's save while it is mounted. */
export function usePendingSave(flush: Flush) {
  const ref = useRef(flush);
  ref.current = flush;
  useEffect(() => {
    const f: Flush = () => ref.current();
    flushers.add(f);
    return () => {
      flushers.delete(f);
    };
  }, []);
}
