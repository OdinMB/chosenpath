import { Privacy } from "../../../src/page/static/Privacy";
import { accessibleText, renderMarkup } from "../../helpers/staticMarkup";

// The real config reads import.meta.env, which Jest cannot parse
jest.mock("../../../src/config", () =>
  jest.requireActual("../../__mocks__/client/config")
);
// The footer navigates; no router is needed to render it once
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => jest.fn(),
}));

describe("Privacy", () => {
  it("names OpenAI, the transfer to the USA, and what is sent", () => {
    const html = renderMarkup(<Privacy />);

    expect(accessibleText(html)).toContain(
      "To write story text and create images, we send your story premise, your choices, and anything you write about yourself to OpenAI (USA). OpenAI processes this data on our behalf under a data processing agreement and doesn't use it for training."
    );
  });

  it("says which cookies the site sets", () => {
    const html = renderMarkup(<Privacy />);

    expect(accessibleText(html)).toContain(
      "We set two cookies: one keeps forms safe, one keeps you signed in."
    );
    expect(html).not.toContain("No cookies policy");
  });

  it("names Pirsch, says it fingerprints, and how not to be counted", () => {
    const text = accessibleText(renderMarkup(<Privacy />));

    expect(text).toContain("We count visits with Pirsch");
    expect(text).toContain("This is a form of fingerprinting.");
    expect(text).toContain('switch on "Do Not Track" in your browser');
    expect(text).not.toMatch(/Simple Analytics|does not collect personal data/i);
  });
});
