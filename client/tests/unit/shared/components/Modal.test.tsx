import type { ReactNode } from "react";
import { Modal } from "../../../../src/shared/components/ui/Modal";
import { attribute, openingTag, renderMarkup } from "../../../helpers/staticMarkup";

// The modal renders into document.body, which Node has none of: here it renders in place
jest.mock("react-dom", () => ({
  ...jest.requireActual("react-dom"),
  createPortal: (node: ReactNode) => node,
}));

/*
 * Every modal is announced as a dialog, named by its title, and holds focus
 * while open (the focus handling itself: dialogFocus.test.ts). First paint.
 */

beforeAll(() => {
  (globalThis as { document?: unknown }).document = { body: {} };
});

afterAll(() => {
  delete (globalThis as { document?: unknown }).document;
});

function dialogTag(html: string): string {
  return openingTag(html, "div", "role", "dialog");
}

describe("Modal", () => {
  it("is a modal dialog named by its title", () => {
    const html = renderMarkup(
      <Modal isOpen onClose={() => undefined} title="Share Link">
        <p>Body</p>
      </Modal>
    );
    const dialog = dialogTag(html);
    const titleId = attribute(dialog, "aria-labelledby");

    expect(dialog).not.toBe("");
    expect(attribute(dialog, "aria-modal")).toBe("true");
    expect(titleId).toBeTruthy();
    expect(html).toContain(`<h2 id="${titleId}" class="text-lg font-medium">Share Link</h2>`);
  });

  it("can take focus itself without joining the Tab order", () => {
    const html = renderMarkup(
      <Modal isOpen onClose={() => undefined} title="Share Link">
        <p>Body</p>
      </Modal>
    );

    expect(attribute(dialogTag(html), "tabindex")).toBe("-1");
  });

  it("is named by its title when a header image stands in place of the title bar", () => {
    const html = renderMarkup(
      <Modal isOpen onClose={() => undefined} title="Worldbuilding Academy" headerImageSrc="/a.jpeg">
        <p>Body</p>
      </Modal>
    );

    expect(attribute(dialogTag(html), "aria-label")).toBe("Worldbuilding Academy");
    expect(attribute(dialogTag(html), "aria-labelledby")).toBeUndefined();
  });

  it("takes a name from ariaLabel when it shows no title", () => {
    const html = renderMarkup(
      <Modal isOpen onClose={() => undefined} ariaLabel="A lighthouse at dusk">
        <p>Body</p>
      </Modal>
    );

    expect(attribute(dialogTag(html), "aria-label")).toBe("A lighthouse at dusk");
  });

  it("renders nothing while closed", () => {
    const html = renderMarkup(
      <Modal isOpen={false} onClose={() => undefined} title="Share Link">
        <p>Body</p>
      </Modal>
    );

    expect(html).toBe("");
  });
});
