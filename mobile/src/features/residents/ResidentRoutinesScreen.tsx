import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { createResidentsApi } from "../../api/residents";
import type { ApiResult, MobileSession } from "../../api/types";
import type { Resident, ResidentRoutine } from "../../../../packages/studio-protocol/src/public";
import { nextRunWords } from "../../api/scheduledAgents";
import { BottomSheet } from "../../components/BottomSheet";
import { Card, CardRow } from "../../components/Card";
import { CircleButton } from "../../components/CircleButton";
import { iconSize, PlusIcon } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle } from "../../components/Screen";
import { SheetOption } from "../../components/SheetOption";
import { useToast } from "../../components/Toast";
import { useNow } from "../../components/useNow";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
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
  const styles = useThemedStyles(createStyles);
  const content = useListContentStyle();
  const toast = useToast();
  const now = useNow(false);
  const handoff = useSheetHandoff();
  const api = useMemo(() => (session ? createResidentsApi(session) : null), [session]);
  const [picked, setPicked] = useState<ResidentRoutine | null>(null);
  const [deleting, setDeleting] = useState<ResidentRoutine | null>(null);

  const act = (work: Promise<ApiResult<unknown>> | undefined, done?: string) => {
    setPicked(null);
    setDeleting(null);
    void work?.then((result) => {
      if (!result.ok) toast.show({ title: words.notDone, message: result.message, tone: "error" });
      else if (done) toast.show(done, "success");
    });
  };

  return (
    <ScreenFrame
      onBack={onBack}
      title={words.title}
      trailing={
        resident ? (
          <CircleButton
            icon={<PlusIcon size={iconSize.md} tone="textPrimary" />}
            label={words.add}
            onPress={() => onEdit()}
          />
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={content}>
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
        ) : resident ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>{words.none(resident.name)}</Text>
            <PrimaryButton label={words.add} onPress={() => onEdit()} />
          </View>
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
            <SheetOption label={words.runNow} onPress={() => act(api?.runRoutine(picked.id), words.started)} />
            <SheetOption
              label={picked.pausedAt === null ? words.pause : words.resume}
              onPress={() => act(api?.pauseRoutine(picked.id, picked.pausedAt === null))}
            />
            <SheetOption
              label={words.edit}
              onPress={() => {
                setPicked(null);
                handoff.after(() => onEdit(picked.id));
              }}
            />
            <SheetOption
              danger
              label={words.delete}
              onPress={() => {
                setPicked(null);
                handoff.after(() => setDeleting(picked));
              }}
            />
          </>
        ) : null}
      </BottomSheet>
      <BottomSheet onClose={() => setDeleting(null)} title={words.deleteSure} visible={deleting !== null}>
        <Text style={styles.emptyText}>{deleting?.title}</Text>
        <PrimaryButton
          label={words.delete}
          onPress={() => deleting && act(api?.deleteRoutine(deleting.id))}
          variant="danger"
        />
        <PrimaryButton label={copy.phone.residents.list.cancel} onPress={() => setDeleting(null)} variant="ghost" />
      </BottomSheet>
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    empty: { gap: space.xl, paddingTop: space.lg },
    emptyText: { ...typography.body, color: colors.textDefault },
  });
