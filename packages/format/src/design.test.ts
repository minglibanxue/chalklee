import { describe, expect, it } from "vitest";
import { chalkLeeDesignHeadingsId, chalkLeeDesignWithHeadings, validateChalkLeeDesign } from "./design";

describe("heading looks in document CSS", () => {
  const css = `:root { --design-primary: #123456; }
h1 { color: red; }
h2, [data-role="subtitle"] { color: blue; }
h2::after { content: "*"; }
h1 span { font-size: inherit !important; }
@media print { h3 { color: green; } p { orphans: 3; } }`;

  it("takes out what styles headings themselves and keeps the rest", () => {
    const next = chalkLeeDesignWithHeadings(css, { id: "band", css: "h2 { color: white; }" });
    expect(next).toContain("--design-primary: #123456");
    expect(next).toContain('[data-role="subtitle"] { color: blue; }');
    expect(next).toContain("h1 span");
    expect(next).toContain("orphans: 3");
    expect(next).not.toMatch(/h1 \{ color: red|h2::after|h3 \{/);
    expect(chalkLeeDesignHeadingsId(next)).toBe("band");
    expect(() => validateChalkLeeDesign(next)).not.toThrow();
  });

  it("replaces a marked look and can leave headings to the application", () => {
    const first = chalkLeeDesignWithHeadings(css, { id: "band", css: "h2 { color: white; }" });
    const second = chalkLeeDesignWithHeadings(first, { id: "bar", css: "h2 { border-left: 4pt solid; }" });
    expect(second.match(/chalklee-headings:/g)).toHaveLength(1);
    expect(second).not.toContain("color: white");
    expect(chalkLeeDesignHeadingsId(second)).toBe("bar");
    const none = chalkLeeDesignWithHeadings(second, null);
    expect(chalkLeeDesignHeadingsId(none)).toBeNull();
    expect(none).not.toMatch(/border-left|chalklee-headings/);
    expect(chalkLeeDesignWithHeadings(undefined, null)).toBe("");
  });
});
