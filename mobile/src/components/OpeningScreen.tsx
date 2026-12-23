import { StyleSheet, View } from "react-native";

import { DogGlyph, DOG_ORANGE } from "../features/dog/DogFigure";
import { useTheme } from "../theme/ThemeProvider";
import { Painting } from "./Painting";

/** How wide the dog is drawn, in points. */
const DOG_SIZE = 128;

/**
 * What shows while the phone reads its pairings: the opening painting with
 * the dog on it, as the desktop opens. It has no timer and no words. The next
 * screen takes its place as soon as the pairings are read.
 */
export function OpeningScreen() {
  const { colors } = useTheme();
  return (
    <View style={[styles.root, { backgroundColor: colors.bgApp }]}>
      <Painting kind="opening" />
      <DogGlyph color={DOG_ORANGE} size={DOG_SIZE} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: "center", justifyContent: "center" },
});
