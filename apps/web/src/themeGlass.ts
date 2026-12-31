import type { ThemeDefinition } from "@t3tools/shared/themePalettes";

let glassWanted = false;

const hasGlassMaterial = (css: string | undefined) =>
  css !== undefined && /--theme-material:\s*glass\b/.test(css);

/** The marker is in the theme's CSS, so duplicates, exports and published copies stay glass. */
export const isGlassTheme = (theme: ThemeDefinition | null) => hasGlassMaterial(theme?.css);

async function showGlass(root: HTMLElement): Promise<void> {
  const applied = (await window.desktopBridge?.setWindowGlass?.(true).catch(() => false)) ?? false;
  // Without a see-through window, index.css paints a backdrop for the glass to sit on.
  if (glassWanted) root.dataset.glass = applied ? "window" : "painted";
}

export function syncThemeGlass(css: string | undefined): void {
  const wanted = hasGlassMaterial(css);
  if (wanted === glassWanted) return;
  glassWanted = wanted;
  const root = document.documentElement;
  if (wanted) {
    void showGlass(root);
    return;
  }
  delete root.dataset.glass;
  void window.desktopBridge?.setWindowGlass?.(false).catch(() => undefined);
}
