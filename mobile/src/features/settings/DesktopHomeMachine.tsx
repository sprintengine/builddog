import { useCallback, useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";

import {
  chooseHomeMachine,
  readDesktopHomeMachine,
  setDesktopTakesPart,
  type DesktopHomeMachineAnswer,
} from "../../api/desktopReads";
import { studioTargetOf } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";
import { BottomSheet } from "../../components/BottomSheet";
import { PrimaryButton } from "../../components/PrimaryButton";
import { SettingsCard, SettingsRow } from "../../components/SettingsRow";
import { SheetOption } from "../../components/SheetOption";
import { Toggle } from "../../components/Toggle";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import type { HomeMachineCandidate } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { hasAnotherHomeMachine, homeMachineLine, homeMachineWaitingLine } from "./homeMachineLogic";

// Under a paired desktop in Settings: which machine is the home machine, whose
// settings the person's other desktops copy, what waits on this desktop and
// why, and whether it keeps its own settings instead. A tap on the home
// machine chooses another, which asks once first. Only the owner's own phone
// sees any of it, and the phone itself can never be chosen.

const POLL_MS = 10_000;

export function DesktopHomeMachine({ session }: { session: MobileSession }) {
  const styles = useThemedStyles(createStyles);
  const [answer, setAnswer] = useState<DesktopHomeMachineAnswer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<HomeMachineCandidate | null>(null);
  const target = studioTargetOf(session);

  const read = useCallback(async () => {
    const result = await readDesktopHomeMachine(target);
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
  const words = copy.phone.settings.desktopHomeMachine;
  if (answer.needsUpdate) {
    return (
      <View style={styles.section}>
        <SettingsCard>
          <SettingsRow meta={words.updateFirstWhy} metaWraps title={words.updateFirst(session.desktopName)} />
        </SettingsCard>
      </View>
    );
  }

  const { state, canChange } = answer;
  const canChoose = canChange && hasAnotherHomeMachine(state);
  const home = homeMachineLine(state, session.desktopName, canChoose);
  const close = () => setChoosing(false);
  const choose = (candidate: HomeMachineCandidate) => {
    close();
    setNotice(null);
    void chooseHomeMachine(target, candidate.environmentId).then((chosen) => {
      if (chosen.ok && chosen.data) setAnswer({ state: chosen.data, canChange });
      else setNotice(words.couldNotChoose(chosen.message ?? ""));
    });
  };
  const keepOwn = (keep: boolean) => {
    setNotice(null);
    void setDesktopTakesPart(target, !keep).then((changed) => {
      if (changed.ok && changed.data) setAnswer({ state: changed.data, canChange });
      else setNotice(words.couldNotKeepOwn(changed.message ?? ""));
    });
  };

  return (
    <View style={styles.section}>
      <SettingsCard>
        <SettingsRow
          accessibilityLabel={home.detail ? `${home.title}. ${home.detail}` : home.title}
          chevron={canChoose}
          meta={home.detail}
          metaWraps
          onPress={
            canChoose
              ? () => {
                  setPicked(null);
                  setChoosing(true);
                }
              : undefined
          }
          title={home.title}
        />
        {state.waiting.map((waiting) => {
          const line = homeMachineWaitingLine(waiting, state, session.desktopName);
          return (
            <SettingsRow
              key={`${waiting.reason}-${waiting.onHome ? "home" : "here"}`}
              meta={line.detail}
              metaWraps
              title={line.title}
            />
          );
        })}
        {canChange && state.home && !state.home.here ? (
          <SettingsRow
            control={<Toggle label={words.keepOwn} onValueChange={keepOwn} value={!state.takesPart} />}
            title={words.keepOwn}
          />
        ) : null}
      </SettingsCard>
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      <BottomSheet
        onBack={picked ? () => setPicked(null) : undefined}
        onClose={close}
        title={picked ? words.makeHome(picked.name) : words.choose}
        visible={choosing}
      >
        {picked ? (
          <>
            <Text style={styles.what}>{words.makeHomeWhat(picked.name)}</Text>
            <PrimaryButton label={words.makeHomeYes} onPress={() => choose(picked)} />
            <PrimaryButton label={words.cancel} onPress={close} variant="ghost" />
          </>
        ) : (
          state.candidates.map((candidate) => {
            const isHome = candidate.environmentId === state.home?.environmentId;
            return (
              <SheetOption
                key={candidate.environmentId}
                label={candidate.name}
                onPress={() => (isHome ? close() : setPicked(candidate))}
                selected={isHome}
              />
            );
          })
        )}
      </BottomSheet>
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
    what: {
      ...typography.body,
      color: colors.textMuted,
      paddingBottom: space.sm,
    },
  });
