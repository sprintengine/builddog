import { Pressable, StyleSheet, Text, useWindowDimensions } from "react-native";
import Svg, { Path } from "react-native-svg";

import { iconSize } from "../../components/glyphs";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { radius, raisedControl, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { ToolKindGlyph } from "./toolGlyphs";

// What the chat can use rather than what it has going on, as quiet buttons
// beside the composer's "+": its MCP servers and its skills, as on the
// desktop (`agentChat/chatMcp.tsx`, `agentChat/chatSkills.tsx`; owner,
// 2026-12-05). Grey glyph, word and count, with no ground until pressed, as
// the "+" beside them. The MCP button wears the warning tone while a server
// failed or waits on a sign-in, since that needs the person to act, and its
// label says so in words.

const skillWords = copy.panels.agentChat.chatSkills;
const mcpWords = copy.panels.agentChat.chatMcp;

// The composer's controls are this high, padded out to the touch floor.
const CONTROL_SIZE = 36;
// Narrower than this, a phone (a small or older one) drops the words and keeps
// each button's glyph and count, so the "+", a send-time tag, the microphone,
// Stop and Send still fit; the row wraps before anything is pushed off.
const WORDS_FROM_WIDTH = 380;

/** Whether the buttons have room for their words on a screen this wide. */
function useShowsWords(): boolean {
  return useWindowDimensions().width >= WORDS_FROM_WIDTH;
}

/** A four-pointed spark with a smaller one beside it: the Skills button's mark, as on the desktop. */
function SkillsGlyph({ color }: { color: string }) {
  return (
    <Svg width={iconSize.sm} height={iconSize.sm} viewBox="0 0 24 24" fill="none">
      <Path
        d="M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9z"
        stroke={color}
        strokeWidth={1.9}
        strokeLinejoin="round"
      />
      <Path
        d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"
        stroke={color}
        strokeWidth={1.9}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** "Skills" and how many this chat can use, beside the "+"; it opens the Skills sheet. */
export function SkillsComposerButton({ count, onOpen }: { count: number | null; onOpen: () => void }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const words = useShowsWords();
  return (
    <Pressable
      accessibilityLabel={skillWords.pill(count)}
      accessibilityRole="button"
      hitSlop={touchSlop(CONTROL_SIZE, CONTROL_SIZE)}
      onPress={onOpen}
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
    >
      <SkillsGlyph color={colors.textMuted} />
      {words ? <Text style={styles.text}>{skillWords.skills}</Text> : null}
      {count !== null ? <Text style={[styles.text, styles.count]}>{String(count)}</Text> : null}
    </Pressable>
  );
}

/** "MCP" and how many servers connected, beside the "+"; it opens the MCP sheet. */
export function McpComposerButton({
  connected,
  total,
  known,
  needing,
  onOpen,
}: {
  connected: number;
  total: number;
  known: boolean;
  needing: number;
  onOpen: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const words = useShowsWords();
  const warn = needing > 0;
  const name = known ? mcpWords.pill(connected, total) : mcpWords.pillServers(total);
  const ink = warn ? colors.toneWarn : colors.textMuted;
  return (
    <Pressable
      accessibilityLabel={warn ? mcpWords.withNeedsAction(name, needing) : name}
      accessibilityRole="button"
      hitSlop={touchSlop(CONTROL_SIZE, CONTROL_SIZE)}
      onPress={onOpen}
      style={({ pressed }) => [styles.button, warn ? styles.warn : null, pressed ? styles.pressed : null]}
    >
      <ToolKindGlyph kind="mcp" color={ink} size={iconSize.sm} />
      {words ? <Text style={[styles.text, { color: ink }]}>{mcpWords.mcp}</Text> : null}
      {known && connected > 0 ? <Text style={[styles.text, styles.count, { color: ink }]}>{String(connected)}</Text> : null}
    </Pressable>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    // Raised, as the "+" is.
    button: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      height: CONTROL_SIZE,
      paddingHorizontal: space.sm,
      ...raisedControl(theme),
      borderRadius: radius.chip,
    },
    warn: { backgroundColor: colors.toneWarnSoft },
    pressed: { backgroundColor: colors.controlFillPressed },
    text: { ...typography.meta, color: colors.textMuted },
    count: { fontVariant: ["tabular-nums"] },
  });
}
