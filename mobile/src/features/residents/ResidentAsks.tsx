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
import { holdings, waitingAsks, type ResidentHolding } from "./residentAskLines";

const words = copy.residents;

// What an agent asks the person for that its desktop holds: a key for a web
// API, and a yes to write to a chat that has full access. The answer goes from
// this phone to that desktop, and never through the agents' container, so
// nothing in there can give it.

/** A card at the foot of the chat for each key and each yes that the agent waits for. */
export function ResidentAskCards({ target, resident }: { target: DesktopTarget; resident: Resident }) {
  const { baseUrl, deviceToken } = target;
  const api = useMemo(() => createResidentsApi({ baseUrl, deviceToken }), [baseUrl, deviceToken]);
  const said = async (work: ReturnType<typeof api.saveKey>): Promise<SecretAnswered> => {
    const answer = await work;
    return answer.ok ? { ok: true } : { ok: false, message: answer.message ?? words.couldNotAnswer };
  };
  return waitingAsks(resident).map(({ kind, ask, line }) =>
    kind === "key" ? (
      <SecretAskBody
        key={ask.name}
        ask={ask}
        goesTo={line}
        answers={{
          save: (name, values) => said(api.saveKey(resident.id, name, values.value ?? "")),
          dismiss: (name) => said(api.forgetKey(resident.id, name)),
        }}
      />
    ) : (
      <SecretAskBody
        key={ask.name}
        ask={ask}
        goesTo={line}
        labels={{ save: words.allow, decline: words.dontAllow }}
        answers={{
          save: (chat) => said(api.allowChat(resident.id, chat)),
          dismiss: (chat) => said(api.forbidChat(resident.id, chat)),
        }}
      />
    ),
  );
}

/** What the agent was given, on the screen where it is changed, each with the way to take it back. */
export function ResidentHeld({ target, resident }: { target: DesktopTarget; resident: Resident }) {
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const held = holdings(resident);
  if (held.length === 0) return null;
  const remove = async ({ kind, id, title }: ResidentHolding) => {
    setRemoving(true);
    const api = createResidentsApi(target);
    const answer = await (kind === "key" ? api.forgetKey(resident.id, id) : api.forbidChat(resident.id, id));
    setRemoving(false);
    if (!answer.ok) toast.show({ title: words.couldNotRemove(title), message: answer.message, tone: "error" });
  };
  return (
    <View style={styles.card}>
      {held.map((each) => (
        <View key={`${each.kind} ${each.id}`} style={styles.row}>
          <View style={styles.words}>
            <Text numberOfLines={1} style={styles.title}>
              {each.title}
            </Text>
            <Text numberOfLines={1} style={styles.about}>
              {each.about}
            </Text>
          </View>
          <Pressable
            accessibilityLabel={words.removeNamed(each.title)}
            accessibilityRole="button"
            disabled={removing}
            onPress={() => void remove(each)}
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
    about: { ...typography.meta, color: theme.colors.textMuted },
    remove: { minHeight: hitTargetMin, justifyContent: "center" },
    removeText: { ...typography.body, color: theme.colors.accentPrimary, fontWeight: fontWeight.medium },
    pressed: { opacity: 0.6 },
  });
