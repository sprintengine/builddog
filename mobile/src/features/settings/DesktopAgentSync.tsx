import { useCallback, useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";

import { readDesktopAgentSync, setDesktopAgentSync } from "../../api/desktopReads";
import { studioTargetOf } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";
import { Card } from "../../components/Card";
import { SettingsRow } from "../../components/SettingsRow";
import { Toggle } from "../../components/Toggle";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import type { AgentSyncState } from "../../../../packages/studio-protocol/src/public";
import { agentSyncRowLine, agentSyncRuntimeName } from "../../../../src/shared/agent-sync-words";
import { copy } from "../../../../src/shared/copy";

// Under a paired desktop in Settings: the switch that keeps that desktop's
// agents' setup the same as the person's other machines, and a row for each
// agent with how its sync stands, as the desktop's own Settings shows it. Only
// the owner's own phone reads or changes it, and a desktop where sync is not
// available draws nothing.

const POLL_MS = 10_000;

export function DesktopAgentSync({ session }: { session: MobileSession }) {
  const styles = useThemedStyles(createStyles);
  const [state, setState] = useState<AgentSyncState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const target = studioTargetOf(session);

  const read = useCallback(async () => {
    const result = await readDesktopAgentSync(target);
    if (result.ok) setState(result.data ?? null);
  }, [target.baseUrl, target.deviceToken]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void read();
    // A phone with the app out of front does not ask: nobody is looking.
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void read();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [read]);

  if (!state || !state.available) return null;
  const words = copy.phone.settings.desktopAgentSync;
  const setEnabled = (enabled: boolean) => {
    setNotice(null);
    void setDesktopAgentSync(target, enabled).then((changed) => {
      if (changed.ok && changed.data) setState(changed.data);
      else setNotice(words.couldNotChange);
    });
  };
  return (
    <View style={styles.section}>
      <Card variant="list">
        <SettingsRow
          title={words.syncSetup}
          control={<Toggle label={words.syncSetup} onValueChange={setEnabled} value={state.enabled} />}
        />
        {state.items.map((item) => (
          <SettingsRow key={item.item} title={agentSyncRuntimeName(item.runtime)} meta={agentSyncRowLine(item, state.enabled, session.desktopName, true)} />
        ))}
      </Card>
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
