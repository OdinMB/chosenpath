/**
 * Keyboard focus for an open dialog: focus moves into it, Tab and Shift+Tab
 * cycle through its controls, Escape closes it, and focus returns to the
 * element that had it before. Written against small interfaces rather than
 * the DOM so it can be tested without one; `useDialogFocus` binds it to React.
 */

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

interface Focusable {
  focus(): void;
}

interface Candidate extends Focusable {
  getClientRects(): { length: number };
}

interface KeyEvent {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
}

export interface DialogFocusHost {
  /** The dialog element; it must accept focus itself (tabIndex -1). */
  dialog: Focusable & { contains(node: unknown): boolean };
  /** The elements in the dialog that may take focus, in document order. */
  candidates(): ArrayLike<Candidate>;
  /** The document: where focus is now, and where keys are heard. */
  page: {
    activeElement: unknown;
    addEventListener(type: "keydown", listener: (event: KeyEvent) => void): void;
    removeEventListener(type: "keydown", listener: (event: KeyEvent) => void): void;
  };
}

// Open dialogs, innermost last: only the innermost one answers the keyboard.
const openDialogs: object[] = [];

/**
 * The index Tab should move focus to among `count` controls, or null to let
 * the browser move it. `current` is -1 when focus is on none of them.
 */
export function wrappedTabIndex(count: number, current: number, backwards: boolean): number | null {
  if (backwards) return current <= 0 ? count - 1 : null;
  return current === -1 || current === count - 1 ? 0 : null;
}

function canTakeFocus(node: unknown): node is Focusable & { isConnected?: boolean } {
  return typeof (node as Focusable | null)?.focus === "function";
}

/** Holds focus in the dialog until the returned release function is called. */
export function holdDialogFocus(host: DialogFocusHost, onEscape: () => void): () => void {
  const { dialog, page } = host;
  const opener = page.activeElement;
  const token = {};
  openDialogs.push(token);

  if (!dialog.contains(page.activeElement)) dialog.focus();

  const onKeyDown = (event: KeyEvent) => {
    if (openDialogs[openDialogs.length - 1] !== token) return;
    if (event.key === "Escape") {
      onEscape();
      return;
    }
    if (event.key !== "Tab") return;

    const controls = Array.from(host.candidates()).filter((el) => el.getClientRects().length > 0);
    if (controls.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const current = controls.indexOf(page.activeElement as Candidate);
    const target = wrappedTabIndex(controls.length, current, event.shiftKey);
    if (target !== null) {
      event.preventDefault();
      controls[target].focus();
    }
  };
  page.addEventListener("keydown", onKeyDown);

  return () => {
    page.removeEventListener("keydown", onKeyDown);
    openDialogs.splice(openDialogs.indexOf(token), 1);
    if (canTakeFocus(opener) && opener.isConnected !== false) opener.focus();
  };
}
