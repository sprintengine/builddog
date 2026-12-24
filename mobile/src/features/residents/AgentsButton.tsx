import type { MobileSession } from "../../api/types";
import { CircleButton } from "../../components/CircleButton";
import { iconSize } from "../../components/glyphs/Glyph";
import { useTheme } from "../../theme/ThemeProvider";
import { copy } from "../../../../src/shared/copy";
import { DogGlyph } from "../dog/DogGlyph";
import { agentsAreOn } from "./residentLines";
import { useDesktopsAgents } from "./useDesktopsAgents";

/**
 * The way to the person's agents in the chat list's top bar, once they are on
 * at any paired desktop. Until then there is nothing to press.
 */
export function AgentsButton({
  sessions,
  onOpenAgents,
}: {
  sessions: readonly MobileSession[];
  onOpenAgents: () => void;
}) {
  const { colors } = useTheme();
  const desktops = useDesktopsAgents(sessions);
  if (!agentsAreOn(desktops)) return null;
  return (
    <CircleButton
      icon={<DogGlyph size={iconSize.lg} color={colors.textPrimary} />}
      label={copy.phone.residents.list.dogBots}
      onPress={onOpenAgents}
    />
  );
}
