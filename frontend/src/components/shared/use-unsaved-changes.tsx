import { useCallback, useEffect, useRef } from "react";
import { useBlocker, useNavigate } from "react-router";
import { ConfirmDialog } from "./confirm-dialog";

/**
 * Asks before a page with unsaved changes is left.
 *
 * @param isUnclear What was entered may have been saved, so leaving must not say that it was not.
 * @returns `leave`, which goes to a page without asking, for use after saving.
 */
export function useUnsavedChanges(isDirty: boolean, isUnclear = false) {
  const navigate = useNavigate();
  const saved = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty && !saved.current && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  const leave = useCallback(
    (to: string) => {
      saved.current = true;
      void navigate(to, { replace: true });
    },
    [navigate],
  );

  const dialog = (
    <ConfirmDialog
      open={blocker.state === "blocked"}
      title={isUnclear ? "Leave without knowing if it was saved?" : "Discard unsaved changes?"}
      confirmLabel={isUnclear ? "Leave" : "Discard changes"}
      cancelLabel={isUnclear ? "Stay here" : "Keep editing"}
      onConfirm={() => blocker.proceed?.()}
      onCancel={() => blocker.reset?.()}
    >
      {isUnclear
        ? "It may already be recorded. Look in the list or the ledger before you enter it again."
        : "What you entered on this page has not been saved."}
    </ConfirmDialog>
  );
  return { leave, dialog };
}
