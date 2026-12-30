import { useCallback, useMemo, useSyncExternalStore } from "react";
import * as z from "zod";
import { useSession } from "./session";

// How one user likes the application to look, in the storage of this browser. Nothing of the business is kept here:
// no names, numbers, searches or IDs of records. Whoever adds a preference has to keep it that way.

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab has changed it.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Undefined before a business is selected. Each user has their own, also on a shared computer. */
function useScope(): string | undefined {
  const state = useSession();
  if (state.status !== "signed-in" || state.profile.activeBusinessId === null) return undefined;
  return `${state.profile.user.id}.${state.profile.activeBusinessId}`;
}

function parse<T>(text: string | null, schema: z.ZodType<T>, fallback: T): T {
  if (text === null) return fallback;
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    // Written by another version, or by hand.
    return fallback;
  }
}

/**
 * A preference of the user for the selected business.
 *
 * @param schema A constant, as is `fallback`.
 */
export function usePreference<T>(name: string, schema: z.ZodType<T>, fallback: T) {
  const scope = useScope();
  const key = scope && `shop-erp.${name}.${scope}`;
  const text = useSyncExternalStore(subscribe, () => (key ? localStorage.getItem(key) : null));
  const value = useMemo(() => parse(text, schema, fallback), [text, schema, fallback]);

  /** Gets the value of now, so that two changes in a row do not lose the first. */
  const change = useCallback(
    (next: (current: T) => T) => {
      if (!key) return;
      const before = localStorage.getItem(key);
      const after = JSON.stringify(next(parse(before, schema, fallback)));
      if (after === before) return;
      localStorage.setItem(key, after);
      listeners.forEach((listener) => listener());
    },
    [key, schema, fallback],
  );
  return [value, change] as const;
}
