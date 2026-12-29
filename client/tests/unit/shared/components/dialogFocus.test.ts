import {
  holdDialogFocus,
  type DialogFocusHost,
} from "../../../../src/shared/components/ui/dialogFocus";

/*
 * A dialog takes keyboard focus while it is open: focus moves into it, Tab and
 * Shift+Tab stay inside it, Escape closes it, and focus goes back to whatever
 * had it before. The client tests have no DOM, so a small stand-in plays the
 * document, the dialog and the elements in it.
 */

type FakeKey = { key: string; shiftKey: boolean; defaultPrevented: boolean };
type KeyListener = (event: { key: string; shiftKey: boolean; preventDefault(): void }) => void;

class FakeElement {
  isConnected = true;
  constructor(
    private readonly page: FakePage,
    readonly name: string,
    private readonly visible = true
  ) {}
  focus(): void {
    this.page.activeElement = this;
  }
  getClientRects(): { length: number } {
    return { length: this.visible ? 1 : 0 };
  }
}

class FakePage {
  activeElement: unknown = null;
  private listeners: KeyListener[] = [];
  addEventListener(_type: "keydown", listener: KeyListener): void {
    this.listeners.push(listener);
  }
  removeEventListener(_type: "keydown", listener: KeyListener): void {
    this.listeners = this.listeners.filter((l) => l !== listener);
  }
  press(key: string, shiftKey = false): FakeKey {
    const event = { key, shiftKey, defaultPrevented: false };
    const keyEvent = { ...event, preventDefault: () => (event.defaultPrevented = true) };
    for (const listener of [...this.listeners]) listener(keyEvent);
    return event;
  }
  get focusedName(): string | undefined {
    return (this.activeElement as FakeElement | null)?.name;
  }
}

function dialogOn(page: FakePage, name: string, children: FakeElement[]): DialogFocusHost {
  const dialog = new FakeElement(page, name);
  return {
    dialog: {
      focus: () => dialog.focus(),
      contains: (node: unknown) => node === dialog || children.includes(node as FakeElement),
    },
    candidates: () => children,
    page,
  };
}

function setUp(childNames = ["close", "name", "save"]) {
  const page = new FakePage();
  const opener = new FakeElement(page, "opener");
  opener.focus();
  const children = childNames.map((name) => new FakeElement(page, name));
  const onEscape = jest.fn();
  const release = holdDialogFocus(dialogOn(page, "dialog", children), onEscape);
  return { page, opener, children, onEscape, release };
}

describe("holdDialogFocus", () => {
  it("moves focus to the dialog itself when it opens", () => {
    const { page } = setUp();

    expect(page.focusedName).toBe("dialog");
  });

  it("leaves focus where it is when something inside the dialog already took it", () => {
    const page = new FakePage();
    const field = new FakeElement(page, "field");
    field.focus();

    holdDialogFocus(dialogOn(page, "dialog", [field]), jest.fn());

    expect(page.focusedName).toBe("field");
  });

  it("moves Tab from the dialog to its first control, and Shift+Tab to its last", () => {
    const forward = setUp();
    expect(forward.page.press("Tab").defaultPrevented).toBe(true);
    expect(forward.page.focusedName).toBe("close");

    const backward = setUp();
    backward.page.press("Tab", true);
    expect(backward.page.focusedName).toBe("save");
  });

  it("wraps Tab from the last control to the first, and Shift+Tab from the first to the last", () => {
    const { page, children } = setUp();

    children[2].focus();
    page.press("Tab");
    expect(page.focusedName).toBe("close");

    page.press("Tab", true);
    expect(page.focusedName).toBe("save");
  });

  it("lets the browser move focus between controls in the middle", () => {
    const { page, children } = setUp();
    children[1].focus();

    expect(page.press("Tab").defaultPrevented).toBe(false);
    expect(page.press("Tab", true).defaultPrevented).toBe(false);
  });

  it("skips controls that aren't shown", () => {
    const page = new FakePage();
    const shown = new FakeElement(page, "shown");
    const hidden = new FakeElement(page, "hidden", false);
    holdDialogFocus(dialogOn(page, "dialog", [shown, hidden]), jest.fn());

    shown.focus();
    page.press("Tab");

    expect(page.focusedName).toBe("shown");
  });

  it("keeps focus on the dialog when it has no controls", () => {
    const { page } = setUp([]);

    expect(page.press("Tab").defaultPrevented).toBe(true);
    expect(page.focusedName).toBe("dialog");
  });

  it("closes on Escape", () => {
    const { page, onEscape } = setUp();

    page.press("Escape");

    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("gives focus back to what had it before, and stops listening, once released", () => {
    const { page, onEscape, release } = setUp();

    release();
    page.press("Escape");

    expect(page.focusedName).toBe("opener");
    expect(onEscape).not.toHaveBeenCalled();
  });

  it("doesn't focus an opener that has left the page", () => {
    const { page, opener, children, release } = setUp();
    children[0].focus();
    opener.isConnected = false;

    release();

    expect(page.focusedName).toBe("close");
  });

  it("lets only the dialog on top answer the keyboard, until it closes", () => {
    const page = new FakePage();
    const outerClose = jest.fn();
    const innerClose = jest.fn();
    const outerButton = new FakeElement(page, "outer button");
    holdDialogFocus(dialogOn(page, "outer", [outerButton]), outerClose);
    outerButton.focus();
    const releaseInner = holdDialogFocus(
      dialogOn(page, "inner", [new FakeElement(page, "inner button")]),
      innerClose
    );

    page.press("Escape");
    expect(innerClose).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();

    releaseInner();
    expect(page.focusedName).toBe("outer button");
    page.press("Escape");
    expect(outerClose).toHaveBeenCalledTimes(1);
  });
});
