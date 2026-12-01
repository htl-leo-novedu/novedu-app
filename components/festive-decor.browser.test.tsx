import { afterEach, describe, expect, test } from "vitest";
import { render } from "vitest-browser-react";
import "@/app/globals.css";
import { FestiveDecor, FestiveStar, Garland, SantaHat } from "./festive-decor";

// The festive theme's decoration against the real stylesheet: every piece is
// hidden until `<html data-festive="christmas">`, shows in both colour themes,
// is decorative only (hidden from assistive technology, no pointer target), and
// the snow loops by `transform` alone.

const root = document.documentElement;

afterEach(() => {
  root.removeAttribute("data-festive");
  root.classList.remove("dark");
});

function Pieces() {
  return (
    <div className="relative h-16 w-96 bg-slate-900">
      <FestiveDecor />
      <FestiveStar />
      <SantaHat />
      <Garland />
    </div>
  );
}

const IDS = ["festive-decor", "festive-star", "santa-hat", "garland"];

describe("festive decoration", () => {
  test("is hidden without the festive theme", async () => {
    const screen = await render(<Pieces />);
    for (const id of IDS) await expect.element(screen.getByTestId(id)).not.toBeVisible();
  });

  test.each(["light", "dark"])("shows under the Christmas theme (%s)", async (mode) => {
    root.dataset.festive = "christmas";
    if (mode === "dark") root.classList.add("dark");
    const screen = await render(<Pieces />);
    for (const id of IDS) await expect.element(screen.getByTestId(id)).toBeVisible();
  });

  test("is decorative only", async () => {
    root.dataset.festive = "christmas";
    const screen = await render(<Pieces />);
    for (const id of IDS) {
      const el = screen.getByTestId(id).element();
      expect(el.getAttribute("aria-hidden")).toBe("true");
      expect(getComputedStyle(el).pointerEvents).toBe("none");
    }
  });

  test("the snow falls by transform, one tile per loop", async () => {
    root.dataset.festive = "christmas";
    const screen = await render(<Pieces />);
    const snow = screen.getByTestId("festive-decor").element().querySelector(".festive-snow");
    if (!snow) throw new Error("no snow layer");
    const style = getComputedStyle(snow);
    expect(style.animationName).toBe("festive-snowfall");
    expect(style.top).toBe("-48px");
    const keyframes = [...document.styleSheets]
      .flatMap((sheet) => {
        try {
          return [...sheet.cssRules];
        } catch {
          return [];
        }
      })
      .flatMap((rule) =>
        "cssRules" in rule ? [rule, ...(rule as CSSGroupingRule).cssRules] : [rule],
      )
      .find(
        (rule): rule is CSSKeyframesRule =>
          rule instanceof CSSKeyframesRule && rule.name === "festive-snowfall",
      );
    expect(keyframes?.cssText).toMatch(/translateY\(48px\)/);
    expect(keyframes?.cssText).not.toMatch(/top|background-position/);
  });
});
