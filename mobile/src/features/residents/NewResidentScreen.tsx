import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";

import { createResidentsApi } from "../../api/residents";
import type { MobileSession } from "../../api/types";
import type { Resident, ResidentComputerCheck } from "../../../../packages/studio-protocol/src/public";
import { AgentsGlyph, iconSize } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { StateBlock } from "../../components/StateBlock";
import { space } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { ResidentMakerScreen } from "./ResidentMakerScreen";

const words = copy.phone.residents.maker;

/**
 * The maker for a new dog bot, once the desktop has said that one could run
 * there. Without Docker it could be designed and never opened, so what is
 * missing is said first. A desktop that does not answer holds nothing back.
 */
export function NewResidentScreen({
  session,
  onBack,
  onDone,
}: {
  session: MobileSession | undefined;
  onBack: () => void;
  onDone: (resident: Resident) => void;
}) {
  const content = useListContentStyle(space["2xl"]);
  const [checked, setChecked] = useState<ResidentComputerCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const live = useRef(true);
  const check = useCallback(async () => {
    if (!session) return;
    setChecking(true);
    const answer = await createResidentsApi(session).checkComputer();
    if (!live.current) return;
    setChecked(answer.ok && answer.data ? answer.data : { problem: null });
    setChecking(false);
  }, [session]);
  useEffect(() => {
    live.current = true;
    // Once it was clear, an open maker is never taken away.
    if (!checked) void check();
    return () => {
      live.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked for each desktop, and by the button after that
  }, [check]);

  if (checked && !checked.problem) return <ResidentMakerScreen onBack={onBack} onDone={onDone} session={session} />;
  const problem = checked?.problem;
  return (
    <ScreenFrame backLabel={words.back} ground="quiet" onBack={onBack} title={copy.phone.residents.list.newDogBot}>
      <ScrollView contentContainerStyle={content}>
        {problem ? (
          <StateBlock
            action={
              problem.canFix
                ? { label: checking ? words.checking : words.checkAgain, onPress: () => void check(), busy: checking }
                : null
            }
            body={problem.canFix ? words.setUpDocker(problem.words, session?.desktopName ?? "") : problem.words}
            icon={<AgentsGlyph size={iconSize.md} tone="textMuted" />}
            title={words.cannotRunOn(session?.desktopName ?? "")}
          />
        ) : (
          <SkeletonRows label={words.checking} />
        )}
      </ScrollView>
    </ScreenFrame>
  );
}
