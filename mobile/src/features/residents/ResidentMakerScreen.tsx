import { useMemo, useRef, useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { createResidentsApi } from "../../api/residents";
import type { MobileSession } from "../../api/types";
import {
  RESIDENT_JOB_MAX_CHARS,
  RESIDENT_NAME_MAX_CHARS,
  type Resident,
  type ResidentLook,
} from "../../../../packages/studio-protocol/src/public";
import { CircleButton } from "../../components/CircleButton";
import { ChevronIcon, iconSize } from "../../components/glyphs";
import { useKeyboardCover } from "../../components/KeyboardRoom";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useScreenBottomInset } from "../../components/Screen";
import { useToast } from "../../components/Toast";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { floatingControl, fontWeight, hitTargetMin, radius, raisedCard, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { RESIDENT_FIRST_LOOK, RESIDENT_PAINTINGS, residentPainting } from "../../../../src/shared/residents";
import { randomResidentLook, RESIDENT_CHOICES, residentColour } from "../../../../src/shared/resident-drawing";
import { ResidentHeldKeys } from "./ResidentKeys";
import { ResidentFigure } from "./ResidentFigure";
import { ResidentPainting, residentPaintingSource } from "./ResidentPainting";

const words = copy.phone.residents.maker;

type Kind = keyof ResidentLook | "painting";
const KINDS: Kind[] = ["colour", "ears", "head", "eyes", "snout", "painting"];

/**
 * Makes one of the person's agents, or changes the name and the look of one.
 * The face and its painting change as they are chosen. While the keyboard is
 * up the choices step aside and the face is smaller, so that on a small phone
 * the field being typed in and the button that finishes are both in view.
 */
export function ResidentMakerScreen({
  session,
  editing,
  onBack,
  onDone,
}: {
  session: MobileSession | undefined;
  /** The one to change; absent to make a new one. */
  editing?: Resident;
  onBack: () => void;
  onDone: (resident: Resident) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const toast = useToast();
  const inset = useScreenBottomInset();
  const typing = useKeyboardCover() > 0;
  const { height } = useWindowDimensions();
  const [name, setName] = useState(editing?.name ?? "");
  const [look, setLook] = useState<ResidentLook>(editing?.look ?? RESIDENT_FIRST_LOOK);
  const [painting, setPainting] = useState<string>(editing?.painting ?? RESIDENT_PAINTINGS[0]);
  const [job, setJob] = useState("");
  const [kind, setKind] = useState<Kind>("colour");
  const [saving, setSaving] = useState(false);
  const nameField = useRef<TextInput>(null);
  const api = useMemo(() => (session ? createResidentsApi(session) : null), [session]);

  const save = async () => {
    // A name is the one thing that it cannot do without, so the button leads to it.
    if (!name.trim()) return nameField.current?.focus();
    if (!api || saving) return;
    setSaving(true);
    const choice = { name: name.trim(), look, painting };
    const result = editing
      ? await api.update(editing.id, choice)
      : await api.create({ ...choice, ...(job.trim() ? { job: job.trim() } : {}) });
    setSaving(false);
    if (result.ok && result.data) onDone(result.data);
    else
      toast.show({ title: editing ? words.notSaved : words.notCreated, message: result.message, tone: "error" });
  };
  const surprise = () => {
    setLook(randomResidentLook(Math.random));
    setPainting(RESIDENT_PAINTINGS[Math.floor(Math.random() * RESIDENT_PAINTINGS.length)] ?? RESIDENT_PAINTINGS[0]);
  };

  const face = typing ? 84 : Math.max(120, Math.min(220, height * 0.24));
  return (
    <ScreenFrame backdrop={<ResidentPainting id={painting} />}>
      <View style={styles.top}>
        <CircleButton
          icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
          label={words.back}
          onPress={onBack}
          variant="floating"
        />
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={styles.scroll}
      >
        <View style={styles.hero}>
          <ResidentFigure clip="waiting-for-input" look={look} size={face} />
          <TextInput
            accessibilityLabel={words.name}
            autoCorrect={false}
            maxLength={RESIDENT_NAME_MAX_CHARS}
            onChangeText={setName}
            placeholder={words.name}
            placeholderTextColor={colors.textSubtle}
            ref={nameField}
            returnKeyType="done"
            style={styles.name}
            value={name}
          />
        </View>
        {typing ? null : (
          <View style={styles.card}>
            <ScrollView
              contentContainerStyle={styles.kinds}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
            >
              {KINDS.map((entry) => (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: entry === kind }}
                  key={entry}
                  onPress={() => setKind(entry)}
                  style={[styles.kind, entry === kind ? styles.kindOn : null]}
                >
                  <Text style={[styles.kindText, entry === kind ? styles.kindTextOn : null]}>
                    {words.choices[entry]}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={styles.options}>
              {kind === "painting"
                ? RESIDENT_PAINTINGS.map((id) => (
                    <Option
                      key={id}
                      label={words.choice(words.choices.painting, id)}
                      onPress={() => setPainting(id)}
                      selected={residentPainting(painting) === id}
                      wide
                    >
                      <Image
                        accessibilityIgnoresInvertColors
                        resizeMode="cover"
                        source={residentPaintingSource(id)}
                        style={styles.picture}
                      />
                    </Option>
                  ))
                : RESIDENT_CHOICES[kind].map((id) => (
                    <Option
                      key={id}
                      label={words.choice(words.choices[kind], id)}
                      onPress={() => setLook((current) => ({ ...current, [kind]: id }))}
                      selected={look[kind] === id}
                    >
                      {kind === "colour" ? (
                        <Swatch id={id} />
                      ) : (
                        // Still, so that only the one being made moves.
                        <ResidentFigure clip="waiting-for-input" look={{ ...look, [kind]: id }} size={50} still />
                      )}
                    </Option>
                  ))}
            </View>
          </View>
        )}
        {editing ? (
          session && !typing ? (
            <ResidentHeldKeys resident={editing} target={session} />
          ) : null
        ) : (
          <TextInput
            accessibilityLabel={words.job}
            maxLength={RESIDENT_JOB_MAX_CHARS}
            multiline
            onChangeText={setJob}
            placeholder={words.job}
            placeholderTextColor={colors.textSubtle}
            style={styles.job}
            textAlignVertical="top"
            value={job}
          />
        )}
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: Math.max(inset, space.lg) }]}>
        <View style={styles.footButton}>
          <PrimaryButton label={words.surprise} onPress={surprise} variant="secondary" />
        </View>
        <View style={styles.footButton}>
          <PrimaryButton disabled={saving} label={editing ? words.done : words.create} onPress={() => void save()} />
        </View>
      </View>
    </ScreenFrame>
  );
}

function Swatch({ id }: { id: string }) {
  const styles = useThemedStyles(createStyles);
  const { coat, trim } = residentColour(id);
  return (
    <View style={styles.swatch}>
      <View style={[styles.swatchHalf, { backgroundColor: coat }]} />
      <View style={[styles.swatchHalf, { backgroundColor: trim }]} />
    </View>
  );
}

function Option({
  label,
  selected,
  wide = false,
  onPress,
  children,
}: {
  label: string;
  selected: boolean;
  wide?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.option, wide ? styles.optionWide : null]}
    >
      <View style={[styles.optionFace, selected ? styles.optionOn : null]}>{children}</View>
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    top: { flexDirection: "row", paddingHorizontal: space.lg, paddingTop: space.xs },
    scroll: { flex: 1 },
    content: { flexGrow: 1, justifyContent: "flex-end", gap: space.lg, paddingHorizontal: space.xl, paddingBottom: space.lg },
    hero: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: space.lg },
    name: {
      ...typography.title,
      ...floatingControl(theme),
      minWidth: 220,
      maxWidth: "100%",
      minHeight: 48,
      paddingHorizontal: space.xl,
      paddingVertical: space.sm,
      borderRadius: radius.shell,
      textAlign: "center",
      color: colors.textPrimary,
    },
    card: { ...raisedCard(theme), borderRadius: radius.shell, paddingVertical: space.sm, gap: space.sm },
    kinds: { paddingHorizontal: space.sm, gap: space["2xs"] },
    kind: {
      minHeight: hitTargetMin,
      justifyContent: "center",
      paddingHorizontal: space.lg,
      borderRadius: radius.chip,
    },
    kindOn: { backgroundColor: colors.bgSelected },
    kindText: { ...typography.body, color: colors.textMuted },
    kindTextOn: { color: colors.textPrimary, fontWeight: fontWeight.medium },
    // Two rows of colours, so that the card is one height for every choice.
    options: { flexDirection: "row", flexWrap: "wrap", minHeight: 136, paddingHorizontal: space.sm },
    option: { width: "25%", height: 68, padding: space["2xs"] },
    optionWide: { width: "33.33%" },
    optionFace: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderRadius: radius.overlay,
      borderWidth: 2,
      borderColor: "transparent",
      backgroundColor: colors.bgWell,
    },
    optionOn: { borderColor: colors.accentPrimary },
    picture: { width: "100%", height: "100%" },
    swatch: { flexDirection: "row", width: 38, height: 38, borderRadius: radius.chip, overflow: "hidden", transform: [{ rotate: "45deg" }] },
    swatchHalf: { flex: 1 },
    job: {
      ...typography.body,
      ...raisedControl(theme),
      minHeight: 72,
      maxHeight: 120,
      paddingHorizontal: space.xl,
      paddingVertical: space.lg,
      borderRadius: radius.shell,
      color: colors.textPrimary,
    },
    foot: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.xl, paddingTop: space.xs },
    footButton: { flex: 1 },
  });
};
