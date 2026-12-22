import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useTheme } from "../theme/ThemeProvider";
import { copy } from "../../../src/shared/copy";
import {
  LOGO_DOG,
  LOGO_DOG_PATH,
  LOGO_EYES,
  LOGO_EYES_PATH,
  LOGO_NAME_AT,
  LOGO_NAME_PATH,
  LOGO_VIEW_BOX,
} from "./logoPaths";

const { left, top, width, height } = LOGO_VIEW_BOX;

/**
 * The BuildDog logo as the brand kit draws it: the dog in its orange beside the
 * name in the logo's own lettering, which takes the theme's text ink. It is as
 * wide as its place, up to 280 points, and is read as one word. The welcome
 * screen wears it; where there is room for the dog alone, the chat list's top
 * bar draws `BuildDogMark`.
 */
export function BuildDogLogo() {
  const { colors } = useTheme();
  return (
    <View accessibilityLabel={copy.phone.components.buildDogLogo.buildDog} accessibilityRole="image" accessible style={styles.logo}>
      <Svg height="100%" viewBox={`${left} ${top} ${width} ${height}`} width="100%">
        <Path d={LOGO_DOG_PATH} fill={LOGO_DOG} />
        <Path d={LOGO_EYES_PATH} fill={LOGO_EYES} />
        <Path
          d={LOGO_NAME_PATH}
          fill={colors.textPrimary}
          fillRule="evenodd"
          transform={`translate(${LOGO_NAME_AT.x} ${LOGO_NAME_AT.y})`}
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  logo: { alignSelf: "center", aspectRatio: width / height, maxWidth: 280, width: "100%" },
});
