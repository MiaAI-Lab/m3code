import {
  DEFAULT_UNIFIED_SETTINGS,
  MAX_GLASS_OPACITY,
  MIN_GLASS_OPACITY,
} from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import type { CSSProperties } from "react";

import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const RANGE = MAX_GLASS_OPACITY - MIN_GLASS_OPACITY;

/** The Glass opacity setting, turned around: it takes that row's place while a glass theme is on. */
export function GlassTransparencyRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { glassOpacity } = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const ratio = (MAX_GLASS_OPACITY - glassOpacity) / RANGE;
  const percent = `${Math.round(ratio * 100)}%`;
  const sliderStyle = {
    "--settings-slider-progress": `${ratio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
  } as CSSProperties;

  return (
    <SettingsRow
      {...searchableSetting("setting-glass-opacity")}
      title={gt("Transparency")}
      description={gt("Set how much shows through the app. At 0% it is solid.")}
      resetAction={
        glassOpacity !== DEFAULT_UNIFIED_SETTINGS.glassOpacity ? (
          <SettingResetButton
            ariaLabel={gt("Reset transparency to default")}
            onClick={() => updateSettings({ glassOpacity: DEFAULT_UNIFIED_SETTINGS.glassOpacity })}
          />
        ) : null
      }
      control={
        <div className="flex w-full items-center gap-3 sm:w-64">
          <output
            className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
            htmlFor="glass-transparency"
          >
            {percent}
          </output>
          <input
            aria-label={gt("Transparency")}
            aria-valuetext={percent}
            className="settings-slider min-w-0 flex-1"
            id="glass-transparency"
            max={RANGE}
            min={0}
            onChange={(event) =>
              updateSettings({
                glassOpacity: MAX_GLASS_OPACITY - Number(event.currentTarget.value),
              })
            }
            step={1}
            style={sliderStyle}
            type="range"
            value={MAX_GLASS_OPACITY - glassOpacity}
          />
        </div>
      }
    />
  );
}
