// Where the user put each app on the launcher. The order lives on this
// device only (like a phone's home screen), by repository, and apps it doesn't
// know yet go at the end by name.
import { useCallback, useState } from "react";
import { z } from "zod";
import { parseJson } from "./schema";

const KEY = "ghc.launcher.order";

function stored(): string[] {
  try {
    return parseJson(z.array(z.string()), localStorage.getItem(KEY)) ?? [];
  } catch {
    return [];
  }
}

/** Forgets the arrangement (account data: cleared on sign-out). */
export function clearLauncherOrder() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was kept then.
  }
}

/** `items` in the saved order; ones it doesn't list follow, as they come. */
export function arrange<T>(items: readonly T[], order: readonly string[], key: (item: T) => string): T[] {
  const rank = new Map(order.map((value, index) => [value, index]));
  const known = items.filter((item) => rank.has(key(item)));
  const rest = items.filter((item) => !rank.has(key(item)));
  known.sort((a, b) => (rank.get(key(a)) ?? 0) - (rank.get(key(b)) ?? 0));
  return [...known, ...rest];
}

/** `keys` with `moved` taken out and put where `target` is. */
export function moveTo(keys: readonly string[], moved: string, target: string): string[] {
  const from = keys.indexOf(moved);
  const to = keys.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [...keys];
  const next = keys.filter((value) => value !== moved);
  next.splice(to, 0, moved);
  return next;
}

/** The saved order, and saving a new one. */
export function useLauncherOrder() {
  const [order, setOrder] = useState(stored);
  const save = useCallback((next: string[]) => {
    setOrder(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Kept for this session only.
    }
  }, []);
  return [order, save] as const;
}
