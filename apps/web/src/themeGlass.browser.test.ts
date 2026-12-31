import type { DesktopBridge } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { applyThemePalette, GLASS_THEME, GROVE_THEME } from "./themePalette";

const root = document.documentElement;

const themeSession = (bridge?: Pick<DesktopBridge, "setWindowGlass">) => {
  if (bridge) window.desktopBridge = bridge as DesktopBridge;
  return {
    [Symbol.dispose]: () => {
      applyThemePalette("system");
      delete window.desktopBridge;
    },
  };
};

it("turns the desktop window clear with the glass theme and solid again after it", async () => {
  const setWindowGlass = vi.fn((enabled: boolean) => Promise.resolve(enabled));
  using _session = themeSession({ setWindowGlass });

  applyThemePalette(GLASS_THEME.id, "dark");
  await vi.waitFor(() => expect(root.dataset.glass).toBe("window"));

  applyThemePalette(GROVE_THEME.id, "dark");
  expect(root.dataset.glass).toBeUndefined();
  expect(setWindowGlass.mock.calls).toEqual([[true], [false]]);
});

it("paints a backdrop where the window cannot be see-through", async () => {
  using _session = themeSession();
  applyThemePalette(GLASS_THEME.id, "light");
  await vi.waitFor(() => expect(root.dataset.glass).toBe("painted"));
});

it("stays solid when the theme changes before the window answers", async () => {
  const answer = Promise.withResolvers<boolean>();
  using _session = themeSession({
    setWindowGlass: (enabled: boolean) => (enabled ? answer.promise : Promise.resolve(false)),
  });

  applyThemePalette(GLASS_THEME.id, "dark");
  applyThemePalette(GROVE_THEME.id, "dark");
  answer.resolve(true);
  await answer.promise;
  await Promise.resolve();
  expect(root.dataset.glass).toBeUndefined();
});
