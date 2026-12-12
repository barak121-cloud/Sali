import { Platform, useColorScheme } from "react-native";

// docs/04 colour tokens, light and dark.
const light = {
  bgGrouped: "#F2F2F7",
  bgSurface: "#FFFFFF",
  bgElevated: "#FFFFFF",
  textPrimary: "#1D1D1F",
  textSecondary: "#6E6E73",
  separator: "#D2D2D7",
  tint: "#0071E3",
  savings: "#1E7B34",
  warning: "#B25000",
  critical: "#D70015",
  stepper: "#EFEFF4",
};
const dark: typeof light = {
  bgGrouped: "#000000",
  bgSurface: "#1C1C1E",
  bgElevated: "#2C2C2E",
  textPrimary: "#F5F5F7",
  textSecondary: "#98989D",
  separator: "#38383A",
  tint: "#0A84FF",
  savings: "#30D158",
  warning: "#FF9F0A",
  critical: "#FF453A",
  stepper: "#2C2C2E",
};
export type Colors = typeof light;

export function useColors(): Colors {
  return useColorScheme() === "dark" ? dark : light;
}

// docs/04 type scale (pt / line height).
export const type = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700" as const },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: "700" as const },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: "600" as const },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600" as const },
  body: { fontSize: 17, lineHeight: 22, fontWeight: "400" as const },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: "400" as const },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: "400" as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: "500" as const },
};

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 20, xxl: 24, xxxl: 32 };
export const radius = { card: 16, sheet: 24, inner: 12 };

/** Web only: no browser focus ring on text fields (the field itself shows focus). */
export const webNoOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};
