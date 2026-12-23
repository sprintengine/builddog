import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";

import { createResidentsApi } from "../../api/residents";
import type { MobileSession } from "../../api/types";
import {
  RESIDENT_ROUTINE_PROMPT_MAX_CHARS,
  RESIDENT_ROUTINE_TITLE_MAX_CHARS,
  type ResidentRoutine,
} from "../../../../packages/studio-protocol/src/public";
import { Card, CardRow } from "../../components/Card";
import { iconSize, ScheduleIcon } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle, useScreenBottomInset } from "../../components/Screen";
import { useToast } from "../../components/Toast";
import { useNow } from "../../components/useNow";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { localTimeZone } from "../scheduled/scheduleEditor";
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
  const { colors } = useTheme();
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
    if (result.ok) onBack();
    else toast.show({ title: words.notDone, message: result.message, tone: "error" });
  };

  return (
    <ScreenFrame onBack={onBack} title={editing ? words.editTitle : words.add}>
      <ScrollView contentContainerStyle={content} keyboardShouldPersistTaps="handled" style={styles.scroll}>
        <Card>
          <TextInput
            accessibilityLabel={words.name}
            autoFocus={!editing}
            maxLength={RESIDENT_ROUTINE_TITLE_MAX_CHARS}
            onChangeText={setTitle}
            placeholder={words.name}
            placeholderTextColor={colors.textSubtle}
            returnKeyType="done"
            style={styles.title}
            value={title}
          />
        </Card>
        <Card>
          <TextInput
            accessibilityLabel={words.prompt}
            maxLength={RESIDENT_ROUTINE_PROMPT_MAX_CHARS}
            multiline
            onChangeText={setPrompt}
            placeholder={words.prompt}
            placeholderTextColor={colors.textSubtle}
            style={styles.prompt}
            textAlignVertical="top"
            value={prompt}
          />
        </Card>
        <Card variant="list">
          <CardRow
            chevron
            first
            leading={<ScheduleIcon size={iconSize.sm} tone="textMuted" />}
            onPress={() => setPicking(true)}
            title={read.ok ? read.words : words.cannotRead}
          />
        </Card>
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: Math.max(inset, space.lg) }]}>
        <PrimaryButton disabled={!ready} label={words.save} onPress={() => void save()} />
      </View>
      <ScheduleSheet
        onceOffered={false}
        onChange={(schedule) => setCron(schedule.cron)}
        onClose={() => setPicking(false)}
        schedule={{ cron, once: null }}
        timezone={timezone}
        visible={picking}
      />
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    scroll: { flex: 1 },
    title: { ...typography.body, fontWeight: fontWeight.medium, color: colors.textPrimary, paddingVertical: 0 },
    prompt: { ...typography.body, minHeight: 96, maxHeight: 200, color: colors.textPrimary, paddingVertical: 0 },
    foot: { paddingHorizontal: space["2xl"], paddingTop: space.sm },
  });
