import { useGT } from "gt-react";

import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/** Settings for masking sensitive values before provider requests leave the machine. */
export function PrivacySettingsPanel() {
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const maskedValues = settings.privacyMaskedValues ?? [];

  return (
    <SettingsPageContainer>
      <SettingsSection id="provider-request-masking" title={gt("Provider request masking")}>
        <SettingsRow
          title={gt("Mask sensitive values")}
          description={gt(
            "Route Claude Code and Codex cloud requests through the local masking gateway. Known values, detected IPs, MACs, hostnames, emails, API keys, and provider secrets are replaced with stable placeholders and restored before replies reach the thread.",
          )}
          settingKeys={["privacyMaskingEnabled"]}
          control={
            <Switch
              checked={settings.privacyMaskingEnabled}
              onCheckedChange={(checked) =>
                updateSettings({ privacyMaskingEnabled: Boolean(checked) })
              }
              aria-label={gt("Mask sensitive values")}
            />
          }
        />
        <SettingsRow
          title={gt("Known values")}
          description={gt(
            "One value per line. Values already present in provider secrets or matched by the built-in rules do not need to be listed again.",
          )}
          settingKeys={["privacyMaskedValues"]}
          control={
            <Textarea
              value={maskedValues.join("\n")}
              onChange={(event) => {
                const next = event.target.value
                  .split(/\r?\n/u)
                  .map((value) => value.trim())
                  .filter((value) => value.length > 0);
                updateSettings({ privacyMaskedValues: next });
              }}
              rows={6}
              aria-label={gt("Known values")}
            />
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
