import { useCallback, useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";

import { chooseDesktopAgentSetup, readDesktopAgentSetup } from "../../api/desktopReads";
import { studioTargetOf } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";
import { SettingsCard, SettingsChoice } from "../../components/SettingsRow";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { AGENT_SETUP_MODES, type AgentSetupMode } from "../../../../packages/studio-protocol/src/public";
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
  const styles = useThemedStyles(createStyles);
  const [answer, setAnswer] = useState<{ setup: AgentSetupMode; canChoose: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const target = studioTargetOf(session);

  const read = useCallback(async () => {
    const result = await readDesktopAgentSetup(target);
    if (result.ok) setAnswer(result.data ?? null);
  }, [target.baseUrl, target.deviceToken]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void read();
    // A phone with the app out of front does not ask: nobody is looking.
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void read();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [read]);

  if (!answer) return null;
  const choose = (setup: AgentSetupMode) => {
    if (!answer.canChoose || setup === answer.setup) return;
    setNotice(null);
    setAnswer({ ...answer, setup });
    void chooseDesktopAgentSetup(target, setup).then((chosen) => {
      if (!chosen.ok) setNotice(copy.settings.agentSetupChoice.couldNotChoose(chosen.message ?? ""));
      void read();
    });
  };
  return (
    <View accessibilityLabel={copy.settings.agentSetupChoice.whichSetup} accessibilityRole="radiogroup" style={styles.section}>
      <SettingsCard>
        {AGENT_SETUP_MODES.map((setup) => (
          <SettingsChoice
            accessibilityLabel={WORDS[setup].label}
            disabled={!answer.canChoose}
            key={setup}
            label={WORDS[setup].label}
            onPress={() => choose(setup)}
            selected={answer.setup === setup}
            sub={WORDS[setup].sub}
          />
        ))}
      </SettingsCard>
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    section: {
      gap: space.sm,
      paddingTop: space.lg,
    },
    notice: {
      ...typography.meta,
      color: colors.textMuted,
      textAlign: "center",
    },
  });
