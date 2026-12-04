import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { KnowledgeGlyph, iconSize } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { space, typography, type Theme } from "../../theme/tokens";
import type { RowTool } from "../../../../packages/conversation-timeline/src/public";
import { DisclosureGlyph } from "./toolGlyphs";
import { knowledgeReadsHead } from "./knowledgeStepLogic";
import { copy } from "../../../../src/shared/copy";

// The steps that used the chat's knowledge base, drawn as the desktop draws
// them (`toolRows/KnowledgeRows.tsx`): the knowledge glyph in its purple, a
// run of reads as one row that opens to the files it read. A search is the
// chat's ordinary step row with this glyph and its question
// (`conversationParts.tsx`), so it opens onto its sources, or its whole
// answer, as any step opens onto its detail.

const words = copy.panels.agentChat.toolRows.knowledgeRow;

/** The knowledge glyph, in its purple while the step is settled and went right. */
export function KnowledgeStepGlyph({ live, failed }: { live: boolean; failed: boolean }) {
  return (
    <KnowledgeGlyph size={iconSize.xs} tone={live ? "accentPrimary" : failed ? "toneError" : "pillKnowledge"} />
  );
}

/** A list of files or sources, one to a line, in the steps' mono. */
export function KnowledgeList({ items }: { items: string[] }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.list}>
      {items.map((item) => (
        <Text key={item} selectable numberOfLines={1} style={styles.item}>
          {item}
        </Text>
      ))}
    </View>
  );
}

/** A run of reads from the knowledge base: "Read 3 files from the knowledge base", opening to the files. */
export const KnowledgeReadsRow = memo(function KnowledgeReadsRow({ tools }: { tools: RowTool[] }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const head = useMemo(() => knowledgeReadsHead(tools), [tools]);
  if (!head.files.length) return null;
  const failed = head.failed ? ` · ${words.failed(head.failed)}` : "";
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${head.label}${failed}`}
        accessibilityState={{ expanded: open }}
        hitSlop={space.xs}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      >
        <KnowledgeStepGlyph live={head.live} failed={head.failed > 0} />
        <Text numberOfLines={1} style={[styles.label, head.live ? styles.labelLive : null]}>
          {head.label}
          {failed ? <Text style={styles.errorInk}>{failed}</Text> : null}
        </Text>
        <View style={styles.end}>
          <DisclosureGlyph open={open} color={colors.textDisabled} />
        </View>
      </Pressable>
      {open ? <KnowledgeList items={head.files.map((file) => file.name)} /> : null}
    </View>
  );
});

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    pressed: { opacity: 0.6 },
    row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 32 },
    label: { ...typography.body, fontSize: 14, color: colors.textMuted, flexShrink: 1 },
    labelLive: { color: colors.textPrimary },
    errorInk: { color: colors.toneError },
    end: { marginLeft: "auto", paddingLeft: space.sm },
    list: { gap: space["2xs"], paddingLeft: space.xl, paddingBottom: space.xs },
    item: { fontFamily: monoFontFamily, fontSize: 12.5, color: colors.textSubtle },
  });
