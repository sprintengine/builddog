import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";

import { useChatOffers } from "../../api/chatOffers";
import { createResidentsApi } from "../../api/residents";
import type { ApiResult, MobileSession } from "../../api/types";
import type { Resident, ResidentRoutine } from "../../../../packages/studio-protocol/src/public";
import { nextRunWords } from "../../api/scheduledAgents";
import { BottomSheet } from "../../components/BottomSheet";
import { Card, CardRow } from "../../components/Card";
import { CircleButton } from "../../components/CircleButton";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { CloseIcon, iconSize, PencilIcon, PlayIcon, PlusIcon, ScheduleIcon } from "../../components/glyphs";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SheetOption } from "../../components/SheetOption";
import { StateBlock } from "../../components/StateBlock";
import { useToast } from "../../components/Toast";
import { useNow } from "../../components/useNow";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { routineLine } from "./routineLines";

const words = copy.phone.residents.routines;

/** What one agent does by itself: each routine with when it runs, and what can be done to it. */
export function ResidentRoutinesScreen({
  session,
  resident,
  routines,
  onBack,
  onEdit,
}: {
  session: MobileSession | undefined;
  resident: Resident | undefined;
  routines: readonly ResidentRoutine[];
  onBack: () => void;
  /** The form: for the routine that is named, or for a new one. */
  onEdit: (routineId?: string) => void;
}) {
  const content = useListContentStyle();
  const styles = useThemedStyles(createStyles);
  // Where that desktop's policy lets nothing run at a set time, the routines
  // stay listed with the reason, and can be paused and deleted.
  const off = useChatOffers(session).schedulesOff;
  const toast = useToast();
  const now = useNow(false);
  const handoff = useSheetHandoff();
  const api = useMemo(() => (session ? createResidentsApi(session) : null), [session]);
  const [picked, setPicked] = useState<ResidentRoutine | null>(null);
  const [deleting, setDeleting] = useState<ResidentRoutine | null>(null);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const act = (work: Promise<ApiResult<unknown>> | undefined, done?: string) => {
    setPicked(null);
    void work?.then((result) => {
      if (!result.ok) toast.show({ title: words.notDone, message: result.message, tone: "error" });
      else if (done) toast.show(done, "success");
    });
  };

  const remove = async (routine: ResidentRoutine) => {
    if (!api || removing) return;
    setRemoving(true);
    setProblem(null);
    const result = await api.deleteRoutine(routine.id);
    setRemoving(false);
    if (!result.ok) return setProblem(result.message ?? words.notDone);
    setAsking(false);
    toast.show(words.deleted, "success");
  };

  return (
    <ScreenFrame
      onBack={onBack}
      title={words.title}
      trailing={
        resident && !off ? (
          <CircleButton
            icon={<PlusIcon size={iconSize.md} tone="textPrimary" />}
            label={words.add}
            onPress={() => onEdit()}
          />
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={content}>
        {off ? <Text style={styles.off}>{off}</Text> : null}
        {routines.length ? (
          <Card variant="list">
            {routines.map((routine, index) => (
              <CardRow
                first={index === 0}
                key={routine.id}
                meta={routineLine(routine, nextRunWords(routine.nextAt, now))}
                onPress={() => setPicked(routine)}
                title={routine.title}
              />
            ))}
          </Card>
        ) : resident && !off ? (
          <StateBlock
            action={{ label: words.add, onPress: () => onEdit() }}
            body={words.none(resident.name)}
            icon={<ScheduleIcon size={iconSize.md} tone="textMuted" />}
            title={words.noneTitle}
          />
        ) : null}
      </ScrollView>
      <BottomSheet
        onClose={() => setPicked(null)}
        onDismiss={handoff.onDismiss}
        title={picked?.title ?? words.title}
        visible={picked !== null}
      >
        {picked ? (
          <>
            {off ? null : (
              <SheetOption icon={<PlayIcon size={iconSize.sm} />} label={words.runNow} onPress={() => act(api?.runRoutine(picked.id), words.started)} />
            )}
            {off && picked.pausedAt !== null ? null : (
              <SheetOption
                icon={<ScheduleIcon size={iconSize.sm} />}
                label={picked.pausedAt === null ? words.pause : words.resume}
                onPress={() =>
                  act(
                    api?.pauseRoutine(picked.id, picked.pausedAt === null),
                    picked.pausedAt === null ? words.pausedNow : words.resumedNow,
                  )
                }
              />
            )}
            {off ? null : (
              <SheetOption
                icon={<PencilIcon size={iconSize.sm} />}
                label={words.edit}
                onPress={() => {
                  setPicked(null);
                  handoff.after(() => onEdit(picked.id));
                }}
              />
            )}
            <SheetOption
              danger
              icon={<CloseIcon size={iconSize.sm} />}
              label={words.delete}
              onPress={() => {
                setPicked(null);
                setDeleting(picked);
                setProblem(null);
                handoff.after(() => setAsking(true));
              }}
            />
          </>
        ) : null}
      </BottomSheet>
      <ConfirmSheet
        body={deleting?.title ?? ""}
        busy={removing}
        busyLabel={words.deleting}
        confirm={words.delete}
        error={problem}
        onCancel={() => setAsking(false)}
        onConfirm={() => deleting && void remove(deleting)}
        title={words.deleteSure}
        visible={asking}
      />
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    off: { ...typography.body, color: colors.textMuted },
  });
