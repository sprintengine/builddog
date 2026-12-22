import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useThemedStyles } from "../../../theme/ThemeProvider";
import { space, type Theme } from "../../../theme/tokens";
import { ChevronIcon } from "../../glyphs";

/** The folds that are open in a reply, by their place in it. */
export const OpenFoldsContext = createContext<Set<string> | null>(null);

/** A fold that a reply wrote (`<details>`): its title, and what it holds once it is open. */
export function ReplyFold({ id, title, children }: { id: string; title: ReactNode; children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  const kept = useContext(OpenFoldsContext);
  const [open, setOpen] = useState(() => kept?.has(id) ?? false);
  return (
    <View style={styles.fold}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={space.xs}
        onPress={() => {
          if (open) kept?.delete(id);
          else kept?.add(id);
          setOpen(!open);
        }}
        style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}
      >
        <ChevronIcon direction={open ? "down" : "right"} />
        {/* The title's words can be selected in a reply; here a tap on them opens the fold. */}
        <View pointerEvents="none" style={styles.title}>
          {title}
        </View>
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const createStyles = (_theme: Theme) =>
  StyleSheet.create({
    fold: { marginBottom: space.sm },
    head: { alignItems: "center", flexDirection: "row", gap: space.xs },
    pressed: { opacity: 0.7 },
    title: { flex: 1 },
    body: { marginTop: space.xs, paddingLeft: space.xl },
  });
