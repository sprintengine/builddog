import { useCallback, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";

import { BottomSheet } from "../../components/BottomSheet";
import { Card, CardRow } from "../../components/Card";
import { CircleButton } from "../../components/CircleButton";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { CloseIcon, iconSize, PlayIcon, PlusIcon, RemoteMachineGlyph, ScheduleIcon } from "../../components/glyphs";
import { haptics } from "../../components/haptics";
import { ScreenFrame, useListContentStyle, useRefreshControl } from "../../components/Screen";
import { SheetOption } from "../../components/SheetOption";
import { SkeletonRows } from "../../components/Skeleton";
import { CantReach, StateBlock } from "../../components/StateBlock";
import { useToast } from "../../components/Toast";
import { useNow } from "../../components/useNow";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, space, typography, type Theme } from "../../theme/tokens";
import type { MobileSession } from "../../api/types";
import {
  canOperateSchedules,
  createScheduledAgentsApi,
  nextRunWords,
  scheduleStatusLine,
  type PhoneScheduledAgent,
  type PhoneScheduledAgents,
  type ScheduledAgentAction,
  type ScheduledAgentsApi,
} from "../../api/scheduledAgents";
import { useChatOffersOf } from "../../api/chatOffers";
import { useChats } from "../conversations/ChatsContext";
import { canReadWorkspaces, chatListUpdateLine } from "../conversations/conversationListLogic";
import { rowActing, rowDone, scheduledView, type ActingRows } from "./scheduledView";
import { studioTargetOf } from "../../api/desktopStudio";
import { copy } from "../../../../src/shared/copy";

const words = copy.phone.scheduled.scheduledAgentsScreen;

type DesktopSchedules = {
  session: MobileSession;
  api: ScheduledAgentsApi;
  read: PhoneScheduledAgents | null;
  error: string | null;
  /** Why nothing runs at a set time there (its policy), or null: its rows say so, and nothing here starts one. */
  off: string | null;
};

const ACTION_DONE: Record<ScheduledAgentAction, string> = {
  run: copy.phone.scheduled.scheduledAgentsScreen.startedItsChatIsIn,
  pause: copy.phone.scheduled.scheduledAgentsScreen.pausedARunAlreadyGoing,
  resume: copy.phone.scheduled.scheduledAgentsScreen.resumedItRunsAtIts,
  delete: copy.phone.scheduled.scheduledAgentsScreen.closedItWillNotRun,
};

/**
 * The scheduled agents on every paired desktop: each a prompt and a schedule,
 * run by that desktop whether or not this phone is awake. A run is a chat,
 * listed with the others. Tapping a schedule offers what the desktop's own row
 * does — Run now, Pause or Resume, and Close — where this phone may operate
 * the desktop; New schedules one in a project there.
 */
export function ScheduledAgentsScreen({
  sessions,
  onBack,
  onNew,
}: {
  sessions: MobileSession[];
  onBack: () => void;
  onNew: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const contentStyle = useListContentStyle();
  const toast = useToast();
  const now = useNow(false);
  const readable = useMemo(() => sessions.filter(canReadWorkspaces), [sessions]);
  const apis = useMemo(
    () =>
      readable.map((session) => ({
        session,
        api: createScheduledAgentsApi(studioTargetOf(session)),
      })),
    [readable],
  );
  const offersOf = useChatOffersOf(readable);
  const { stale } = useChats();
  const [reads, setReads] = useState<Record<string, { read: PhoneScheduledAgents | null; error: string | null }>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [picked, setPicked] = useState<{ desktop: DesktopSchedules; agent: PhoneScheduledAgent } | null>(null);
  // The one being asked about, kept while its question slides away.
  const [closing, setClosing] = useState<{ desktop: DesktopSchedules; agent: PhoneScheduledAgent } | null>(null);
  const [asking, setAsking] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  // Each schedule is busy by itself: a run may take a minute to start, and the
  // others can be paused or closed meanwhile.
  const [acting, setActing] = useState<ActingRows<ScheduledAgentAction>>({});
  const actingNow = useRef(acting);
  const changeActing = (next: ActingRows<ScheduledAgentAction>) => {
    actingNow.current = next;
    setActing(next);
  };
  const handoff = useSheetHandoff();

  const load = useCallback(async () => {
    const answers = await Promise.all(apis.map(async ({ session, api }) => ({ session, result: await api.list() })));
    setReads((current) => {
      const next = { ...current };
      for (const { session, result } of answers) {
        next[session.deviceId] = result.ok
          ? { read: result.data ?? { agents: [], pausedAll: null }, error: null }
          : {
              read: current[session.deviceId]?.read ?? null,
              error: result.message ?? copy.phone.scheduled.scheduledAgentsScreen.theDesktopDidNotAnswer,
            };
      }
      return next;
    });
  }, [apis]);

  // Read each time it comes into view, so one made on New is listed on the way back.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      void load().finally(() => {
        if (live) setLoading(false);
      });
      return () => {
        live = false;
      };
    }, [load]),
  );

  const refresh = useCallback(() => {
    setRefreshing(true);
    void load().finally(() => setRefreshing(false));
  }, [load]);
  const refreshControl = useRefreshControl(refresh, refreshing);

  const desktops: DesktopSchedules[] = apis.map(({ session, api }) => ({
    session,
    api,
    read: reads[session.deviceId]?.read ?? null,
    error: reads[session.deviceId]?.error ?? null,
    off: offersOf(session).schedulesOff,
  }));
  const withAgents = desktops.filter((desktop) => (desktop.read?.agents.length ?? 0) > 0);
  const count = withAgents.reduce((total, desktop) => total + (desktop.read?.agents.length ?? 0), 0);
  const oneDesktop = readable.length <= 1;
  const view = scheduledView({
    loading,
    desktops: desktops.map((desktop) => ({
      name: desktop.session.desktopName,
      agents: desktop.read?.agents.length ?? null,
      failed: desktop.error !== null,
      update: chatListUpdateLine(stale, desktop.session.deviceId),
    })),
  });
  const canMake = desktops.some(({ session, off }) => canOperateSchedules(session) && !off);
  const allOff = canMake ? null : (desktops.find(({ off }) => off)?.off ?? null);

  // Undefined where the schedule is busy already, which a second tap finds.
  const actOn = async (target: { desktop: DesktopSchedules; agent: PhoneScheduledAgent }, action: ScheduledAgentAction) => {
    const key = rowKey(target.desktop, target.agent);
    const busy = rowActing(actingNow.current, key, action);
    if (!busy) return undefined;
    changeActing(busy);
    haptics.tap();
    try {
      const result = await target.desktop.api.act(target.agent.id, action);
      void load();
      return result.ok ? null : (result.message ?? words.theDesktopRefusedIt);
    } finally {
      changeActing(rowDone(actingNow.current, key));
    }
  };
  const act = (action: ScheduledAgentAction) => {
    const target = picked;
    setPicked(null);
    if (!target) return;
    void actOn(target, action).then((problem) => {
      if (problem !== undefined) toast.show(problem ?? ACTION_DONE[action], problem ? "error" : "success");
    });
  };
  const close = async () => {
    if (!closing) return;
    setCloseError(null);
    const problem = await actOn(closing, "delete");
    if (problem === undefined) return;
    if (problem) return setCloseError(problem);
    setAsking(false);
    toast.show(ACTION_DONE.delete, "success");
  };

  return (
    <ScreenFrame
      backLabel={copy.phone.scheduled.scheduledAgentsScreen.backToSettings}
      count={count > 0 ? count : undefined}
      onBack={onBack}
      title={copy.phone.scheduled.scheduledAgentsScreen.scheduled}
      trailing={
        canMake ? (
          <CircleButton icon={<PlusIcon size={iconSize.md} />} label={copy.phone.scheduled.scheduledAgentsScreen.newScheduledAgent} onPress={onNew} />
        ) : undefined
      }
    >
      <ScrollView contentContainerStyle={contentStyle} refreshControl={refreshControl}>
        {view.show === "loading" ? (
          <SkeletonRows label={copy.phone.scheduled.scheduledAgentsScreen.readingTheDesktopsScheduledAgents} />
        ) : view.show === "none" ? (
          <StateBlock
            action={canMake ? { label: words.newScheduledAgent, onPress: onNew } : null}
            body={canMake ? words.noneBody : (allOff ?? words.noneBodyNoNew)}
            icon={<ScheduleIcon size={iconSize.md} tone="textMuted" />}
            title={words.noneTitle}
          />
        ) : (
          withAgents.map((desktop) => (
            <View key={desktop.session.deviceId} style={styles.group}>
              {oneDesktop ? null : (
                <View style={styles.groupHead}>
                  <RemoteMachineGlyph size={iconSize.sm} />
                  <Text accessibilityRole="header" style={styles.groupName}>
                    {desktop.session.desktopName}
                  </Text>
                </View>
              )}
              <Card variant="list">
                {desktop.read!.agents.map((agent, index) => {
                  const pausedAll = desktop.read!.pausedAll !== null && !desktop.off;
                  const next = agent.paused || pausedAll ? copy.phone.scheduled.scheduledAgentsScreen.paused : nextRunWords(agent.nextRunAt, now);
                  const busy = acting[rowKey(desktop, agent)] ?? null;
                  const operable = canOperateSchedules(desktop.session);
                  return (
                    <CardRow
                      accessibilityHint={operable && !busy ? copy.phone.scheduled.scheduledAgentsScreen.runNowPauseResumeOr : undefined}
                      accessibilityLabel={copy.phone.scheduled.scheduledAgentsScreen.in(agent.title, agent.projectName, scheduleStatusLine(agent, pausedAll))}
                      first={index === 0}
                      key={agent.id}
                      // Room for why the last run failed.
                      metaNumberOfLines={3}
                      meta={`${agent.projectName} · ${scheduleStatusLine(agent, pausedAll, !busy)}`}
                      onPress={operable && !busy ? () => setPicked({ desktop, agent }) : undefined}
                      title={agent.title}
                      trailing={busy ? (busy === "run" ? words.startingIt : words.saving) : (next ?? undefined)}
                    />
                  );
                })}
              </Card>
            </View>
          ))
        )}
        {view.updates.map((line) => (
          <Text key={line} style={styles.update}>
            {line}
          </Text>
        ))}
        {view.unreachable.length > 0 ? <CantReach names={view.unreachable} onRetry={refresh} retrying={refreshing} /> : null}
      </ScrollView>
      <BottomSheet onClose={() => setPicked(null)} onDismiss={handoff.onDismiss} title={picked?.agent.title ?? copy.phone.scheduled.scheduledAgentsScreen.scheduledAgent} visible={picked !== null}>
        {picked ? (
          <View style={styles.sheet}>
            {picked.desktop.off ? null : (
              <SheetOption icon={<PlayIcon size={iconSize.sm} />} label={words.runNow} onPress={() => act("run")} sub={words.runNowSub} />
            )}
            {picked.agent.paused && picked.desktop.off ? null : (
              <SheetOption
                icon={<ScheduleIcon size={iconSize.sm} />}
                label={picked.agent.paused ? words.resumeSchedule : words.pauseSchedule}
                onPress={() => act(picked.agent.paused ? "resume" : "pause")}
              />
            )}
            <SheetOption
              danger
              icon={<CloseIcon size={iconSize.sm} />}
              label={words.closeSchedule}
              onPress={() => {
                setClosing(picked);
                setCloseError(null);
                setPicked(null);
                handoff.after(() => setAsking(true));
              }}
            />
          </View>
        ) : null}
      </BottomSheet>
      <ConfirmSheet
        body={words.closeScheduleKeepsChats}
        busy={closing !== null && acting[rowKey(closing.desktop, closing.agent)] === "delete"}
        busyLabel={words.closing}
        confirm={words.closeSchedule}
        error={closeError}
        onCancel={() => setAsking(false)}
        onConfirm={() => void close()}
        title={words.closeQuestion(closing?.agent.title ?? "")}
        visible={asking}
      />
    </ScreenFrame>
  );
}

const rowKey = (desktop: DesktopSchedules, agent: PhoneScheduledAgent) => `${desktop.session.deviceId}/${agent.id}`;

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    group: {
      gap: space.sm,
    },
    groupHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space["2xs"],
      paddingTop: space.sm,
    },
    groupName: {
      ...typography.meta,
      fontWeight: fontWeight.medium,
      color: colors.textMuted,
    },
    update: { ...typography.body, color: colors.textMuted, padding: space.md },
    sheet: {
      gap: space.xs,
    },
  });
