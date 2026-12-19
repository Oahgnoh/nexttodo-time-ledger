/** Category colours are NextTodo folder colours: a preset name that follows the theme (`blue` → `--nt-color-blue`),
 * or the user's own `#rrggbb`. Tally's categories have colours, so the plugin keeps them as user data, never as
 * fixed styling. */

export const COLOR_PRESETS = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "purple",
  "pink",
  "brown",
  "gray",
] as const;

export type ColorPreset = (typeof COLOR_PRESETS)[number];

/** Approximate sRGB values of the presets, for exports and for charts that need a real colour. */
export const PRESET_HEX: Record<ColorPreset, string> = {
  red: "#d03b3b",
  orange: "#eb6834",
  amber: "#eda100",
  yellow: "#e3bd00",
  lime: "#7cb342",
  green: "#2e8b3d",
  teal: "#1baf7a",
  cyan: "#0f9b9b",
  blue: "#2a78d6",
  indigo: "#5c5cd6",
  purple: "#8e5cd9",
  pink: "#e87ba4",
  brown: "#8a5a2b",
  gray: "#8a8a86",
};

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isPreset(color: string): color is ColorPreset {
  return (COLOR_PRESETS as readonly string[]).includes(color);
}

export function isHexColor(color: string): boolean {
  return HEX.test(color);
}

/** A colour usable in CSS and SVG: a theme variable for a preset, the hex itself otherwise. */
export function cssColor(color: string | undefined): string {
  if (!color) return "var(--nt-outline)";
  if (HEX.test(color)) return color;
  if (isPreset(color)) return `var(--nt-color-${color})`;
  return "var(--nt-outline)";
}

/** The colour as an actual hex value, reading the theme variable when the browser can. */
export function resolvedColor(color: string | undefined): string {
  if (!color) return PRESET_HEX.gray;
  if (HEX.test(color)) return color;
  if (isPreset(color)) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(`--nt-color-${color}`).trim();
    if (HEX.test(raw)) return raw;
    // `color-mix()` or another computed value: let the browser resolve it once.
    try {
      const probe = document.createElement("span");
      probe.style.cssText = `position:fixed;visibility:hidden;color:var(${cssColor(color)})`;
      document.body.append(probe);
      const computed = getComputedStyle(probe).color;
      probe.remove();
      const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(computed);
      if (match) {
        return `#${[match[1], match[2], match[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
      }
    } catch {
      /* fall through to the approximation */
    }
    return PRESET_HEX[color];
  }
  return PRESET_HEX.gray;
}

/** For a Tally export, which only takes `#rrggbb`. */
export function exportHex(color: string | undefined): string {
  if (!color) return PRESET_HEX.gray;
  if (HEX.test(color)) return color.toUpperCase();
  if (isPreset(color)) return PRESET_HEX[color];
  return PRESET_HEX.gray;
}

/** Black or white text, whichever reads better on `hex`. */
export function readableTextColor(hex: string): string {
  const value = hex.replace("#", "");
  if (value.length !== 6) return "#FFFFFF";
  const channel = (start: number) => {
    const c = parseInt(value.slice(start, start + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;
  return blackContrast >= whiteContrast ? "#111111" : "#FFFFFF";
}
