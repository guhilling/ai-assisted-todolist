import { dark, light, type Theme } from "./theme";

/** WCAG's relative luminance of a `#rrggbb` colour. */
function luminance(colour: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(colour.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG's contrast ratio between two colours, from 1 to 21. */
function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const texts = ["text", "textMuted", "accent", "brandStrong", "danger"] as const;
const grounds = ["bg", "surfaceRaised"] as const;

/**
 * The pairs held under 4.5:1 in the dark theme: on the charcoal raised grey the pale red has 3.9:1
 * and the logo green 4.45:1, which Gunnar accepted for raised surfaces that stand apart from the
 * page (#759; "Black and charcoal for the dark page" in doc/decisions/frontend.md).
 */
const darkFloors: Partial<Record<`${(typeof texts)[number]} on ${(typeof grounds)[number]}`, number>> = {
  "danger on surfaceRaised": 3.7,
  "brandStrong on surfaceRaised": 4.4,
};

/**
 * Every colour text is set in can be read on the page and on the raised grey (#527): WCAG's 4.5:1,
 * but for the dark pairs above. `theme.test.ts` keeps these the website's colours, so this holds
 * for both.
 */
describe.each([
  ["light", light, {}],
  ["dark", dark, darkFloors],
] as [string, Theme, typeof darkFloors][])("the %s colours", (_, theme, floors) => {
  it.each(
    texts.flatMap((text) => grounds.map((ground) => [text, ground] as const)),
  )("set %s readably on %s", (text, ground) => {
    expect(contrast(theme[text], theme[ground])).toBeGreaterThanOrEqual(
      floors[`${text} on ${ground}`] ?? 4.5,
    );
  });
});
