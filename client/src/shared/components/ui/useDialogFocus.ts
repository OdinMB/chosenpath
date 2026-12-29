import { RefObject, useEffect, useRef } from "react";
import { FOCUSABLE_SELECTOR, holdDialogFocus } from "./dialogFocus";

/**
 * Holds keyboard focus in the dialog `ref` points to while `isOpen`: see
 * `holdDialogFocus`. Escape calls the latest `onClose`.
 */
export function useDialogFocus(
  ref: RefObject<HTMLElement>,
  isOpen: boolean,
  onClose: () => void
): void {
  // Read through a ref, so a new onClose each render doesn't re-run the hold
  // (which would take focus back to the dialog itself).
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!isOpen || !dialog) return;
    return holdDialogFocus(
      {
        dialog,
        candidates: () => dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        page: document,
      },
      () => onCloseRef.current()
    );
  }, [isOpen, ref]);
}
