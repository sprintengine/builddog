import type { MobileSession } from "../../api/types";
import { CircleButton } from "../../components/CircleButton";
import { iconSize } from "../../components/glyphs/Glyph";
import { useTheme } from "../../theme/ThemeProvider";
import type { ConversationTarget } from "../conversations/conversationLogic";
import { copy } from "../../../../src/shared/copy";
import { DogButton } from "../dog/DogButton";
import { DogGlyph } from "../dog/DogFigure";
import { agentsAreOn } from "./residentLines";
import { useDesktopsAgents } from "./useDesktopsAgents";

/**
 * The way to the person's agents in the chat list's top bar, in Dog's place:
 * one button once agents are on, on any paired desktop, with Dog first in what
 * it opens. With only Dog on it is Dog's own button, and with neither there is
 * nothing to press.
 */
export function AgentsButton({
  session,
  sessions,
  onOpenDog,
  onOpenAgents,
}: {
  /** The desktop that the phone is looking at, whose Dog the button opens. */
  session: MobileSession | null;
  sessions: readonly MobileSession[];
  onOpenDog: (target: ConversationTarget) => void;
  onOpenAgents: () => void;
}) {
  const { colors } = useTheme();
  const desktops = useDesktopsAgents(sessions);
  if (!agentsAreOn(desktops)) return <DogButton session={session} onOpen={onOpenDog} />;
  return (
    <CircleButton
      icon={<DogGlyph size={iconSize.lg} color={colors.textPrimary} />}
      label={copy.phone.residents.list.agents}
      onPress={onOpenAgents}
    />
  );
}
