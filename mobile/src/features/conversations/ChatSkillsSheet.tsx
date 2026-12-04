import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { BottomSheet } from "../../components/BottomSheet";
import { SearchField } from "../../components/SearchField";
import { SkillMark } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { radius, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import type { ConversationSkillArtwork } from "../../../../packages/conversation-protocol/src/skillArtwork";
import { chatSkillShortName, chatSkillsCard } from "../../../../packages/conversation-timeline/src/public";
import { useSkillUses } from "../../storage/skillUses";
import type { SkillsRead } from "./chatSkillsLogic";

// The Skills pill's sheet on the phone: the desktop's Skills card
// (`agentChat/chatSkills.tsx`) as a bottom sheet, since a card above the box
// would sit under the thumb and the keyboard. A search, the skills this phone
// used lately as chips, then every skill the chat's CLI runs, grouped by where
// it comes from. Tapping one puts it in the box.

const words = copy.panels.agentChat.chatSkills;

type Skill = { name: string; description?: string; insertText?: string; pluginArtwork?: ConversationSkillArtwork };

/** The hue at a strength, as the pills mix their wash: `#rrggbb` plus alpha. */
function wash(hex: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/iu.test(hex)) return hex;
  return `${hex}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

export function ChatSkillsSheet({
  visible,
  read,
  onClose,
  onPick,
}: {
  visible: boolean;
  read: SkillsRead;
  onClose: () => void;
  onPick: (skill: Skill) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const uses = useSkillUses();
  const [query, setQuery] = useState("");
  const skills = useMemo(
    () => (read.state === "ready" ? read.skills.map((skill) => ({ ...skill, key: skill.name })) : []),
    [read],
  );
  const card = useMemo(() => chatSkillsCard(skills, uses, query), [skills, uses, query]);
  const close = () => {
    setQuery("");
    onClose();
  };
  const pick = (skill: Skill) => {
    setQuery("");
    onPick(skill);
  };
  return (
    <BottomSheet visible={visible} onClose={close} title={words.skills}>
      <SearchField value={query} onChangeText={setQuery} placeholder={words.search(skills.length)} />
      {card.recent.length > 0 ? (
        <View style={styles.section}>
          <View style={styles.chips} accessibilityLabel={words.recent}>
            {card.recent.map((skill) => (
              <Pressable
                key={skill.name}
                accessibilityRole="button"
                accessibilityLabel={skill.name}
                accessibilityHint={skill.description}
                onPress={() => pick(skill)}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    borderColor: wash(colors.pillSkills, 0.34),
                    backgroundColor: wash(colors.pillSkills, pressed ? 0.22 : 0.11),
                  },
                ]}
              >
                <SkillMark name={skill.name} artwork={skill.pluginArtwork} size={18} />
                <Text style={styles.chipText}>{chatSkillShortName(skill.name)}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {read.state === "loading" || read.state === "idle" ? (
        <View style={styles.status}>
          <ActivityIndicator color={colors.textSubtle} />
          <Text style={styles.statusText}>{words.reading}</Text>
        </View>
      ) : null}
      {read.state === "failed" ? <Text style={styles.failed}>{words.couldNotRead(read.message)}</Text> : null}
      {read.state === "ready" && card.matches === 0 ? (
        <Text style={styles.statusText}>{query.trim() ? words.noMatch(query.trim()) : words.none}</Text>
      ) : null}
      {card.groups.map((group) => (
        <View key={group.key} style={styles.section}>
          <Text style={styles.heading}>{group.title ?? words.yourSkills}</Text>
          {group.skills.map((skill) => (
            <Pressable
              key={skill.name}
              accessibilityRole="button"
              accessibilityLabel={skill.name}
              accessibilityHint={skill.description}
              onPress={() => pick(skill)}
              style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            >
              <SkillMark name={skill.name} artwork={skill.pluginArtwork} size={28} />
              <View style={styles.rowText}>
                <Text numberOfLines={1} style={styles.name}>
                  {chatSkillShortName(skill.name)}
                </Text>
                {skill.description ? (
                  <Text numberOfLines={1} style={styles.description}>
                    {skill.description}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))}
        </View>
      ))}
    </BottomSheet>
  );
}

function createStyles({ colors }: Theme) {
  return StyleSheet.create({
    section: { paddingTop: space.md, gap: space["2xs"] },
    heading: { ...typography.meta, color: colors.textSubtle, paddingBottom: space["2xs"] },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      minHeight: 32,
      paddingLeft: space["2xs"],
      paddingRight: space.md,
      borderRadius: radius.chip,
      borderWidth: StyleSheet.hairlineWidth * 2,
    },
    chipText: { ...typography.meta, color: colors.textPrimary },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
    pressed: { opacity: 0.7 },
    rowText: { flex: 1, minWidth: 0 },
    name: { ...typography.body, color: colors.textPrimary },
    description: { ...typography.meta, color: colors.textSubtle },
    status: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.md },
    statusText: { ...typography.meta, color: colors.textMuted, paddingVertical: space.md },
    failed: { ...typography.meta, color: colors.toneError, paddingVertical: space.md },
  });
}
