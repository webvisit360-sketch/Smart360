import { useCallback, useState } from "react";

/**
 * Marks an action as completed for exactly the inputs it was completed with
 * (owner, 13. 12. 2026). `done` stays true until `key` changes, e.g. the user
 * edits a value or picks different rows, so a white »done« button never
 * claims success for unsaved changes.
 */
export function useDoneMarker(key: unknown) {
  const current = JSON.stringify(key ?? null);
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const markDone = useCallback((completedKey?: unknown) => {
    setDoneKey(completedKey === undefined ? current : JSON.stringify(completedKey ?? null));
  }, [current]);
  const clearDone = useCallback(() => setDoneKey(null), []);
  return { done: doneKey !== null && doneKey === current, markDone, clearDone };
}
