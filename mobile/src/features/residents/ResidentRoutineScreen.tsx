import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { createResidentsApi } from "../../api/residents";
import type { MobileSession } from "../../api/types";
import {
  RESIDENT_ROUTINE_PROMPT_MAX_CHARS,
  RESIDENT_ROUTINE_TITLE_MAX_CHARS,
  type ResidentRoutine,
} from "../../../../packages/studio-protocol/src/public";
import { Card, CardRow } from "../../components/Card";
import { FormField, FormInput } from "../../components/FormField";
import { iconSize, ScheduleIcon } from "../../components/glyphs";
import { LeaveQuestion } from "../../components/LeaveQuestion";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle, useScreenBottomInset } from "../../components/Screen";
import { useToast } from "../../components/Toast";
import { useNow } from "../../components/useNow";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { localTimeZone } from "../../../../src/shared/schedule-editor";
import { DEFAULT_SCHEDULE_CRON, readSchedule } from "../scheduled/schedulePick";
import { ScheduleSheet } from "../scheduled/ScheduleSheet";

const words = copy.phone.residents.routines;

/** A routine of one agent's: its title, what to do, and when. */
export function ResidentRoutineScreen({
  session,
  residentId,
  editing,
  onBack,
}: {
  session: MobileSession | undefined;
  residentId: string;
  editing?: ResidentRoutine;
  onBack: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const content = useListContentStyle();
  const inset = useScreenBottomInset();
  const toast = useToast();
  const now = useNow(false);
  const api = useMemo(() => (session ? createResidentsApi(session) : null), [session]);
  const [title, setTitle] = useState(editing?.title ?? "");
  const [prompt, setPrompt] = useState(editing?.prompt ?? "");
  const [cron, setCron] = useState(editing?.schedule.cron ?? DEFAULT_SCHEDULE_CRON);
  // One made on a desktop in another place keeps the zone that it was made in.
  const [timezone] = useState(() => editing?.schedule.timezone ?? localTimeZone());
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const read = readSchedule(cron, timezone, now);
  const ready = !!api && !!title.trim() && !!prompt.trim() && read.ok && !saving;

  const save = async () => {
    if (!api || !ready) return;
    setSaving(true);
    const result = await api.saveRoutine({
      ...(editing ? { id: editing.id } : {}),
      residentId,
      title: title.trim(),
      prompt,
      schedule: { cron, timezone },
    });
    setSaving(false);
    if (result.ok) {
      toast.show(words.saved, "success");
      setSaved(true);
    } else toast.show({ title: words.notDone, message: result.message, tone: "error" });
  };

  // Left on the next draw, once there is nothing unsaved for Back to ask about.
  const [saved, setSaved] = useState(false);
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (saved) back.current();
  }, [saved]);
  const dirty =
    !saved &&
    (title !== (editing?.title ?? "") ||
      prompt !== (editing?.prompt ?? "") ||
      cron !== (editing?.schedule.cron ?? DEFAULT_SCHEDULE_CRON));
  const missing = [
    ...(title.trim() ? [] : [words.missingTitle]),
    ...(prompt.trim() ? [] : [words.missingPrompt]),
    ...(read.ok ? [] : [words.missingTime]),
  ];

  return (
    <ScreenFrame onBack={onBack} title={editing ? words.editTitle : words.add}>
      <ScrollView contentContainerStyle={content} keyboardShouldPersistTaps="handled" style={styles.scroll}>
        <FormField label={words.name}>
          <FormInput
            accessibilityLabel={words.name}
            autoFocus={!editing}
            maxLength={RESIDENT_ROUTINE_TITLE_MAX_CHARS}
            onChangeText={setTitle}
            returnKeyType="done"
            value={title}
          />
        </FormField>
        <FormField label={words.prompt}>
          <FormInput
            accessibilityLabel={words.prompt}
            maxLength={RESIDENT_ROUTINE_PROMPT_MAX_CHARS}
            multiline
            onChangeText={setPrompt}
            style={styles.prompt}
            value={prompt}
          />
        </FormField>
        <FormField label={words.when}>
          <Card variant="list">
            <CardRow
              chevron
              first
              leading={<ScheduleIcon size={iconSize.sm} tone="textMuted" />}
              onPress={() => setPicking(true)}
              title={read.ok ? read.words : words.cannotRead}
            />
          </Card>
        </FormField>
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: Math.max(inset, space.lg) }]}>
        {missing.length > 0 ? <Text style={styles.missing}>{words.missing(missing)}</Text> : null}
        <PrimaryButton busy={saving} disabled={!ready} label={saving ? words.saving : words.save} onPress={() => void save()} />
      </View>
      <ScheduleSheet
        onceOffered={false}
        onChange={(schedule) => setCron(schedule.cron)}
        onClose={() => setPicking(false)}
        schedule={{ cron, once: null }}
        timezone={timezone}
        visible={picking}
      />
      <LeaveQuestion dirty={dirty} />
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    scroll: { flex: 1 },
    prompt: { minHeight: 120, maxHeight: 220 },
    foot: { gap: space.sm, paddingHorizontal: space["2xl"], paddingTop: space.sm },
    missing: { ...typography.meta, color: colors.textMuted, textAlign: "center" },
  });
