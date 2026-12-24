import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { createResidentsApi } from "../../api/residents";
import type { DesktopTarget } from "../../api/desktopStudio";
import type { SecretAnswered } from "../../api/secretAsks";
import type { Resident } from "../../../../packages/studio-protocol/src/public";
import { useToast } from "../../components/Toast";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, hitTargetMin, radius, raisedCard, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { SecretAskBody } from "../conversations/SecretAskCard";
import { heldKeys, keySites, waitingKeyAsks } from "./residentKeyLines";

const words = copy.residents;

// The keys for web APIs that an agent is given. Its desktop keeps them and
// asks for them itself, so what is typed goes from this phone to that desktop
// and never into the agents' container.

/** A card at the foot of the chat for each key that the agent waits for. */
export function ResidentKeyCards({ target, resident }: { target: DesktopTarget; resident: Resident }) {
  const { baseUrl, deviceToken } = target;
  const api = useMemo(() => createResidentsApi({ baseUrl, deviceToken }), [baseUrl, deviceToken]);
  const said = async (work: ReturnType<typeof api.saveKey>): Promise<SecretAnswered> => {
    const answer = await work;
    return answer.ok ? { ok: true } : { ok: false, message: answer.message ?? words.couldNotAnswer };
  };
  return waitingKeyAsks(resident).map(({ ask, goesTo }) => (
    <SecretAskBody
      key={ask.name}
      ask={ask}
      goesTo={goesTo}
      answers={{
        save: (name, values) => said(api.saveKey(resident.id, name, values.value ?? "")),
        dismiss: (name) => said(api.forgetKey(resident.id, name)),
      }}
    />
  ));
}

/** The keys that an agent holds, on the screen where it is changed, each with the way to take it back. */
export function ResidentHeldKeys({ target, resident }: { target: DesktopTarget; resident: Resident }) {
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const held = heldKeys(resident);
  if (held.length === 0) return null;
  const remove = async (name: string, title: string) => {
    setRemoving(true);
    const answer = await createResidentsApi(target).forgetKey(resident.id, name);
    setRemoving(false);
    if (!answer.ok) toast.show({ title: words.couldNotRemove(title), message: answer.message, tone: "error" });
  };
  return (
    <View style={styles.card}>
      {held.map((key) => (
        <View key={key.name} style={styles.row}>
          <View style={styles.words}>
            <Text numberOfLines={1} style={styles.title}>
              {key.title}
            </Text>
            <Text numberOfLines={1} style={styles.sites}>
              {keySites(key).join(", ")}
            </Text>
          </View>
          <Pressable
            accessibilityLabel={words.removeNamed(key.title)}
            accessibilityRole="button"
            disabled={removing}
            onPress={() => void remove(key.name, key.title)}
            style={({ pressed }) => [styles.remove, pressed ? styles.pressed : null]}
          >
            <Text style={styles.removeText}>{words.remove}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    card: { ...raisedCard(theme), borderRadius: radius.shell, paddingHorizontal: space.xl, paddingVertical: space.sm },
    row: { flexDirection: "row", alignItems: "center", gap: space.lg, paddingVertical: space.sm },
    words: { flex: 1 },
    title: { ...typography.body, color: theme.colors.textPrimary },
    sites: { ...typography.meta, color: theme.colors.textMuted },
    remove: { minHeight: hitTargetMin, justifyContent: "center" },
    removeText: { ...typography.body, color: theme.colors.accentPrimary, fontWeight: fontWeight.medium },
    pressed: { opacity: 0.6 },
  });
