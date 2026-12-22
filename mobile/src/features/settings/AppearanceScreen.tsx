import { ScrollView, StyleSheet, Text, View } from "react-native";

import { AgentGlyph, iconSize } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SettingsCard, SettingsChoice, SettingsGroupLabel, SettingsRow } from "../../components/SettingsRow";
import { Toggle } from "../../components/Toggle";
import {
  themePreferenceLabel,
  themePreferences,
  useThemePreference,
  useThemedStyles,
} from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";

/**
 * The themes, as rows with a check on one card. System follows the phone and
 * wears the BuildDog pair; the others pin one theme on this device.
 *
 * Under them, the desktop's Agent characters switch: whether the agents a
 * chat sends off are drawn as characters or as the plain working mark and
 * lifecycle shapes.
 */
export function AppearanceScreen({ onBack }: { onBack: () => void }) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle(space.sm);
  const { preference, setPreference, isPreferenceUnsaved, agentCharacters, setAgentCharacters } =
    useThemePreference();

  return (
    <ScreenFrame backLabel={copy.phone.settings.appearanceScreen.backToSettings} onBack={onBack} title={copy.phone.settings.appearanceScreen.appearance}>
      <ScrollView contentContainerStyle={contentStyle}>
        <SettingsCard>
          {themePreferences.map((option) => (
            <SettingsChoice
              accessibilityLabel={copy.phone.settings.appearanceScreen.useAppearance(themePreferenceLabel[option])}
              key={option}
              label={themePreferenceLabel[option]}
              onPress={() => setPreference(option)}
              selected={option === preference}
            />
          ))}
        </SettingsCard>
        <SettingsGroupLabel>{copy.phone.settings.appearanceScreen.agents}</SettingsGroupLabel>
        <SettingsCard>
          <SettingsRow
            control={<Toggle label={copy.phone.settings.appearanceScreen.agentCharacters} onValueChange={setAgentCharacters} value={agentCharacters} />}
            // The row shows what the switch does: a character while on, the
            // working mark while off.
            icon={<AgentGlyph agentId="appearance-preview" size={iconSize.lg} state="working" />}
            title={copy.phone.settings.appearanceScreen.agentCharacters}
          />
        </SettingsCard>
        {isPreferenceUnsaved ? (
          <View accessibilityRole="alert">
            <Text style={styles.unsaved}>{copy.phone.settings.appearanceScreen.couldnTSaveThisChoice}</Text>
          </View>
        ) : null}
      </ScrollView>
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    unsaved: {
      ...typography.meta,
      color: colors.toneWarn,
      paddingHorizontal: space["2xs"],
      paddingTop: space["2xs"],
    },
  });
