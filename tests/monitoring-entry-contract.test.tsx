// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { entries } from "../infrastructure/external-access/entry.mjs";
import { EntryLoadingScreen } from "@/components/security/login-card";

describe("monitoring entry", () => {
  it("shares the standalone Google gateway's wave geometry without loading a remote asset", () => {
    const view = renderToStaticMarkup(<EntryLoadingScreen title="Підготовка реєстру обладнання…" />);
    const contours = (html: string) =>
      Array.from(html.matchAll(/<path d="(M0 \d+ C[^"]+)" opacity="([^"]+)"/g), ([, d, opacity]) => [
        d,
        Number(opacity),
      ]);
    const reference = contours(entries.start);
    expect(reference).toHaveLength(55);
    expect(contours(view)).toEqual(reference);
    expect(view).toContain('src="/icon.svg"');
    expect(view).not.toMatch(/(?:href|src)="(?:https?:)?\/\//);
    expect(view).toContain('role="status"');
    expect(view).toContain("Підготовка реєстру обладнання…");
    expect(view).toContain("Призупинити анімацію");
    expect(view).toContain("Відновити анімацію");
  });
});
