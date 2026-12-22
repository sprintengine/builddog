import { StyleSheet, Text, View } from "react-native";

import { BuildDogWordmark } from "../../components/BuildDogWordmark";
import { Card } from "../../components/Card";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, type Theme, typography } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { DogGlyph, DOG_ORANGE } from "../dog/DogFigure";

const DOG_SIZE = 80;

/**
 * The first screen a phone with no paired desktop sees: the setup painting,
 * which its route draws, and one raised card where a thumb is, with the dog,
 * the name and one door.
 *
 * One door, because there is one way in. The phone pairs with a desktop over
 * the tailnet, and that needs no account: possession of Studio's one-time
 * link is the credential. There is no sign-in on this path.
 */
export function WelcomeScreen({ onStartPairing }: { onStartPairing: () => void }) {
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.root}>
      <Card variant="hero" style={styles.card}>
        <View accessibilityLabel={copy.phone.pairing.welcomeScreen.buildDog} accessible style={styles.mark}>
          <DogGlyph color={DOG_ORANGE} size={DOG_SIZE} />
          <BuildDogWordmark size="display" />
        </View>
        <Text style={styles.lead}>{copy.phone.pairing.welcomeScreen.pairWithStudioOnA}</Text>
        <PrimaryButton label={copy.phone.pairing.welcomeScreen.pairWithADesktop} onPress={onStartPairing} />
      </Card>
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "flex-end",
      padding: space.xl,
    },
    card: { gap: space.xl },
    mark: {
      alignItems: "center",
      gap: space.sm,
    },
    lead: {
      ...typography.body,
      color: colors.textMuted,
      textAlign: "center",
    },
  });
