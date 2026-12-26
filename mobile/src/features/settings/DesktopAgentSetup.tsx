import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { chooseDesktopAgentSetup, readDesktopAgentSetup } from "../../api/desktopReads";
import type { MobileSession } from "../../api/types";
import { SettingsCard, SettingsGroupLabel, SettingsChoice, SettingsNote } from "../../components/SettingsRow";
import { space } from "../../theme/tokens";
import { AGENT_SETUP_MODES, type AgentSetupMode } from "../../../../packages/studio-protocol/src/public";
import { useDesktopAnswer } from "./useDesktopAnswer";
import { copy } from "../../../../src/shared/copy";

// Which setup a paired desktop's agents read, under that desktop in Settings:
// BuildDog's own, which can sync across the person's machines, or their
// existing global setup, which their terminal uses too. The same two choices
// as the desktop's own Settings, chosen from here when this pairing may.

const POLL_MS = 30_000;

const WORDS: Record<AgentSetupMode, { label: string; sub: string }> = {
  builddog: { label: copy.settings.agentSetupChoice.own, sub: copy.settings.agentSetupChoice.ownLine },
  global: { label: copy.settings.agentSetupChoice.existing, sub: copy.settings.agentSetupChoice.existingLine },
};

export function DesktopAgentSetup({ session }: { session: MobileSession }) {
  const { target, answer, setAnswer, read } = useDesktopAnswer(session, readDesktopAgentSetup, POLL_MS);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState<AgentSetupMode | null>(null);

  if (!answer) return null;
  const choose = (setup: AgentSetupMode) => {
    if (!answer.canChoose || saving || setup === answer.setup) return;
    setNotice(null);
    setSaving(setup);
    setAnswer({ ...answer, setup });
    void chooseDesktopAgentSetup(target, setup).then((chosen) => {
      setSaving(null);
      if (!chosen.ok) setNotice(copy.settings.agentSetupChoice.couldNotChooseWhy(chosen.message ?? ""));
      void read();
    });
  };
  return (
    <View accessibilityLabel={copy.settings.agentSetupChoice.whichSetup} accessibilityRole="radiogroup" style={styles.section}>
      <SettingsGroupLabel>{copy.settings.agentSetupChoice.whichSetup}</SettingsGroupLabel>
      <SettingsCard>
        {AGENT_SETUP_MODES.map((setup) => (
          <SettingsChoice
            accessibilityLabel={WORDS[setup].label}
            disabled={!answer.canChoose}
            key={setup}
            label={WORDS[setup].label}
            onPress={() => choose(setup)}
            saving={saving === setup}
            selected={answer.setup === setup}
            sub={WORDS[setup].sub}
          />
        ))}
      </SettingsCard>
      {notice ? <SettingsNote centered>{notice}</SettingsNote> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: space.sm,
    paddingTop: space.lg,
  },
});
