import { StyleSheet, Text, View } from "react-native";

import { BuildDogLogo } from "../../components/BuildDogLogo";
import { Card } from "../../components/Card";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, type Theme, typography } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";

/**
 * The first screen a phone with no paired desktop sees: the setup painting,
 * which its route draws, and one raised card where a thumb is, with the logo
 * and one door.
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
        <View style={styles.logo}>
          <BuildDogLogo />
        </View>
        <Text style={styles.lead}>{copy.phone.pairing.welcomeScreen.pairWithStudioOnA}</Text>
        <View style={styles.steps}>
          {copy.phone.pairing.welcomeScreen.steps.map((step, index) => (
            <View key={step} accessible accessibilityLabel={`${index + 1}. ${step}`} style={styles.step}>
              <Text style={styles.number}>{index + 1}</Text>
              <Text style={styles.stepText}>{step}</Text>
            </View>
          ))}
        </View>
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
    steps: { gap: space.lg },
    step: { flexDirection: "row", gap: space.lg },
    number: { ...typography.body, minWidth: 16, textAlign: "center", color: colors.textSubtle, fontVariant: ["tabular-nums"] },
    stepText: { ...typography.body, color: colors.textDefault, flex: 1 },
    logo: { paddingVertical: space.md },
    lead: {
      ...typography.body,
      color: colors.textPrimary,
      textAlign: "center",
    },
  });
