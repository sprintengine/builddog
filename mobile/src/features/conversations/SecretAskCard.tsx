import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import type { StudioSecretAsk } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import type { PhoneChatOffers } from "../../api/chatOffers";
import type { ConversationApi } from "../../api/desktopConversations";
import type { SecretAnswered } from "../../api/secretAsks";
import { PrimaryButton } from "../../components/PrimaryButton";
import { SECRET_TEXT_INPUT_PROPS } from "../../components/secretTextInput";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, hitTargetMin, radius, raisedCard, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { secretAskGoesTo, secretAskReady, secretAskSettled, secretPageHost } from "./secretAskLogic";

// A password, a key or another secret that the chat's agent asks the person
// for (`secret.ask`), drawn where the call is, as the desktop draws it. What
// is typed is this card's own state: it is in no draft, no cache and no
// message, and it goes up by a method of its own.

const t = copy.panels.agentChat.secretAsk;

/** One chat's asks, and the person's answers to them. */
export type ChatSecretAsks = {
  follow(onAsks: (asks: readonly StudioSecretAsk[]) => void): () => void;
  /** Whether a key for a website is asked for here. A dog bot's own desktop asks for those. */
  takesKeys: boolean;
  /** Null for a pairing that may follow the chat and not act in it. */
  answers: {
    save(name: string, values: Record<string, string>): Promise<SecretAnswered>;
    dismiss(name: string): Promise<SecretAnswered>;
  } | null;
};

/** The chat's asks, or null where its desktop keeps none for this pairing: the call is then its step. */
export function useChatSecretAsks(
  offers: Pick<PhoneChatOffers, "secretAsks" | "answerSecrets">,
  api: ConversationApi | null | undefined,
  key: { workspaceId: string; agentId: string },
  takesKeys: boolean,
): ChatSecretAsks | null {
  const { secretAsks: served, answerSecrets } = offers;
  const { workspaceId, agentId } = key;
  return useMemo(() => {
    if (!served || !api) return null;
    const ref = { workspaceId, agentId };
    return {
      takesKeys,
      follow: (onAsks) => api.secretAsks.follow(ref, onAsks),
      answers: answerSecrets
        ? {
            save: (name, values) => api.secretAsks.save(ref, name, values),
            dismiss: (name) => api.secretAsks.dismiss(ref, name),
          }
        : null,
    };
  }, [served, answerSecrets, api, workspaceId, agentId, takesKeys]);
}

export function SecretAskCard({
  name,
  running,
  asks,
  fallback,
}: {
  name: string;
  /** The call has not answered, so the desktop may not have the ask yet. */
  running: boolean;
  asks: ChatSecretAsks;
  /** Drawn instead of an ask that the desktop no longer keeps. */
  fallback: ReactNode;
}) {
  const [heard, setHeard] = useState<readonly StudioSecretAsk[] | null>(null);
  useEffect(() => {
    setHeard(null);
    return asks.follow(setHeard);
  }, [asks]);
  const ask = heard?.find((each) => each.name === name);
  if (!ask) return heard && !running ? <>{fallback}</> : null;
  // A dog bot's desktop keeps such a key and asks for it itself, so what was typed here would go into the bots' container.
  if (ask.use.kind === "site" && !asks.takesKeys) return <>{fallback}</>;
  return <SecretAskBody ask={ask} goesTo={secretAskGoesTo(ask)} answers={asks.answers} />;
}

/** One ask: the card while it waits, and a line once it is answered. `goesTo` says where the value is kept and sent. */
export function SecretAskBody({
  ask,
  goesTo,
  labels = { save: t.save, decline: t.decline },
  answers,
}: {
  ask: StudioSecretAsk;
  goesTo: string;
  /** What the two buttons say. An ask with no field to fill is a question for a yes. */
  labels?: { save: string; decline: string };
  answers: ChatSecretAsks["answers"];
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const settled = secretAskSettled(ask);
  const waiting = settled === null;
  // Answered here or on another device: nothing that was typed stays behind.
  useEffect(() => {
    if (!waiting) setTyped({});
  }, [waiting]);

  const answer = async (work: () => Promise<SecretAnswered>) => {
    if (sending) return;
    setSending(true);
    setProblem(null);
    const answered = await work();
    setSending(false);
    if (!answered.ok) setProblem(answered.message);
  };
  const dismiss = () => {
    if (answers) void answer(() => answers.dismiss(ask.name));
  };
  const alert = problem ? (
    <Text accessibilityLiveRegion="polite" style={styles.problem}>
      {problem}
    </Text>
  ) : null;

  if (settled !== null)
    return (
      <View style={styles.settled}>
        <Text style={styles.quiet}>{settled}</Text>
        {ask.state === "saved" && answers ? (
          <Pressable
            accessibilityRole="button"
            disabled={sending}
            hitSlop={space.md}
            onPress={dismiss}
            style={({ pressed }) => (pressed ? styles.pressed : null)}
          >
            <Text style={styles.link}>{t.forget}</Text>
          </Pressable>
        ) : null}
        {alert}
      </View>
    );

  const ready = secretAskReady(ask, typed);
  const save = () => {
    if (ready && answers) void answer(() => answers.save(ask.name, typed));
  };
  const only = ask.fields.length === 1;
  const host = secretPageHost(ask.url);
  return (
    <View style={styles.card}>
      <View style={styles.words}>
        <Text style={styles.title}>{ask.title}</Text>
        <Text style={styles.reason}>{ask.reason}</Text>
        {host && ask.url ? (
          <Pressable
            accessibilityRole="link"
            hitSlop={space.sm}
            onPress={() => void Linking.openURL(ask.url!).catch(() => undefined)}
            style={({ pressed }) => [styles.page, pressed ? styles.pressed : null]}
          >
            <Text style={styles.link}>{host}</Text>
          </Pressable>
        ) : null}
      </View>
      {answers
        ? ask.fields.map((field) => {
            const label = field.optional ? t.optional(field.label) : field.label;
            return (
              <View key={field.name} style={styles.field}>
                {only ? null : <Text style={styles.label}>{label}</Text>}
                <TextInput
                  {...SECRET_TEXT_INPUT_PROPS}
                  accessibilityHint={goesTo}
                  accessibilityLabel={only ? ask.title : label}
                  editable={!sending}
                  onChangeText={(value) => {
                    setTyped((now) => ({ ...now, [field.name]: value }));
                    setProblem(null);
                  }}
                  onSubmitEditing={save}
                  placeholderTextColor={colors.textSubtle}
                  returnKeyType="done"
                  secureTextEntry={field.hidden}
                  style={styles.input}
                  value={typed[field.name] ?? ""}
                />
              </View>
            );
          })
        : null}
      <Text style={styles.quiet}>{goesTo}</Text>
      {alert}
      {answers ? (
        <View style={styles.actions}>
          <PrimaryButton label={labels.save} disabled={!ready || sending} onPress={save} />
          <PrimaryButton variant="ghost" label={labels.decline} disabled={sending} onPress={dismiss} />
        </View>
      ) : (
        <Text style={styles.quiet}>{t.waiting}</Text>
      )}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    // The chat's other requests are drawn on the same card (ConversationScreen's `requestCard`).
    card: {
      marginVertical: space.xs,
      gap: space.lg,
      padding: space.xl,
      ...raisedCard(theme),
      borderRadius: radius.composer,
      boxShadow: depth.float,
    },
    words: { gap: space.xs },
    title: { ...typography.heading, fontSize: 17, lineHeight: 22, color: colors.textPrimary },
    reason: { ...typography.body, color: colors.textDefault },
    page: { alignSelf: "flex-start" },
    link: { ...typography.meta, color: colors.accentPrimary, fontWeight: fontWeight.medium },
    field: { gap: space.xs },
    label: { ...typography.meta, color: colors.textDefault, fontWeight: fontWeight.medium },
    input: {
      ...typography.body,
      color: colors.textPrimary,
      ...raisedControl(theme),
      borderRadius: radius.control,
      padding: space.md,
      minHeight: hitTargetMin,
    },
    quiet: { ...typography.meta, color: colors.textMuted },
    problem: { ...typography.meta, color: colors.toneError },
    actions: { gap: space.sm },
    settled: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, paddingVertical: space.xs },
    pressed: { opacity: 0.6 },
  });
};
