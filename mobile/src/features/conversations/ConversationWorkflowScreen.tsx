import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";

import {
  formatStepDuration,
  workflowAgentElapsedMs,
  workflowAgentLine,
  workflowBoard,
  workflowPhaseMarks,
  workflowSegments,
  type AgentLane,
} from "../../../../packages/conversation-timeline/src/public";
import type {
  ConversationWorkflow,
  ConversationWorkflowAgent,
} from "../../../../packages/conversation-protocol/src/public";
import { BottomSheet } from "../../components/BottomSheet";
import { PrimaryButton } from "../../components/PrimaryButton";
import { Screen } from "../../components/Screen";
import { ChevronIcon, CliLogo, iconSize, WorkflowGlyph } from "../../components/glyphs";
import { useReducedMotion } from "../../components/motion";
import { useNow } from "../../components/useNow";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedCard, space, typography, withAlpha, type Theme } from "../../theme/tokens";
import { monoFontFamily } from "../../theme/fonts";
import { copy } from "../../../../src/shared/copy";
import { chatThreadCli } from "./launchLogic";
import { useLiveConversation, type LiveConversationKey } from "./liveConversation";
import { formatTokens, harnessName, laneLabel } from "./subagentLogic";

const words = copy.panels.agentChat.workflows;

/**
 * A workflow the chat's agent started, as its board (the desktop's
 * `agentChat/workflowBoard.tsx`, in the phone's shapes): the header with its
 * phases, counts, time, tokens and Stop, then its agents queued, running and
 * done, one under another since a phone has no room for columns. A card opens
 * a sheet with its line in full and one row per agent that worked on it, each
 * opening that agent's thread. It reads the chat's own live state, so it
 * keeps up as the workflow runs; Back returns to the chat.
 */
export function ConversationWorkflowScreen({
  conversation,
  taskId,
  onBack,
  onOpenAgent,
}: {
  conversation: LiveConversationKey;
  taskId: string;
  onBack: () => void;
  onOpenAgent: (laneId: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const live = useLiveConversation(conversation);
  const workflow = live?.pills.workflows?.find((candidate) => candidate.taskId === taskId);
  // The desktop stamped when each agent started, by its own clock.
  const now = useNow(workflow?.status === "running") + (live?.clockOffset() ?? 0);
  const [selected, setSelected] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  const back = live?.effectiveThread.title;
  if (!live || !workflow)
    return (
      <Screen title={words.workflow} onBack={onBack} {...(back ? { backLabel: back } : {})}>
        <Text style={styles.meta}>{live ? words.notInChat : copy.phone.conversations.conversationAgentsScreen.openTheChatToFollow}</Text>
      </Screen>
    );
  const board = workflowBoard(workflow);
  const marks = workflowPhaseMarks(workflow);
  const cli = chatThreadCli(live.effectiveThread);
  const laneOf = (agent: ConversationWorkflowAgent) => live.lanes.find((lane) => lane.id === agent.laneId);
  const kidsOf = (agent: ConversationWorkflowAgent) => live.lanes.filter((lane) => lane.parentId === agent.laneId);
  const canStop =
    workflow.status === "running" &&
    workflow.toolUseId !== undefined &&
    live.stopsAgents &&
    live.effectiveThread.capabilities?.stopSubagent === true;
  const stop = () => {
    if (!workflow.toolUseId) return;
    setStopping(true);
    void live.stopAgent(workflow.toolUseId).then((result) => {
      setStopping(false);
      if (!result.ok) live.setNotice(words.stopFailed(result.message));
    });
  };
  const time =
    workflow.status === "running" && workflow.startedAt !== undefined
      ? formatStepDuration(now - workflow.startedAt)
      : workflow.usage
        ? formatStepDuration(workflow.usage.durationMs)
        : null;
  const meta = [
    workflow.agentsReported
      ? words.counts(board.counts.done, board.counts.total, board.counts.running, board.counts.queued)
      : null,
    workflow.status !== "running" ? words.ended[workflow.status] : null,
    time,
    workflow.usage ? formatTokens(workflow.usage.totalTokens) : null,
  ].filter(Boolean);
  const selectedAgent = selected === null ? undefined : workflow.agents.find((agent) => agent.index === selected);
  const card = (agent: ConversationWorkflowAgent) => {
    const lane = laneOf(agent);
    const line = workflowAgentLine(agent, lane?.report ?? null);
    const kids = kidsOf(agent);
    const elapsed = workflowAgentElapsedMs(agent, now);
    return (
      <Pressable
        key={agent.index}
        accessibilityRole="button"
        accessibilityLabel={words.card(agent.label, words.state[agent.state])}
        onPress={() => setSelected(agent.index)}
        style={({ pressed }) => [styles.card, agent.state === "queued" ? styles.cardQueued : null, pressed ? styles.pressed : null]}
      >
        <Text numberOfLines={1} style={styles.cardTitle}>
          {agent.label}
        </Text>
        {line ? (
          <Text numberOfLines={2} style={[styles.cardLine, agent.state === "failed" ? styles.failed : null]}>
            {line}
          </Text>
        ) : null}
        {agent.state === "queued" ? null : (
          <View style={styles.cardAgents}>
            <CliLogo cli={cli} size={iconSize.xs} />
            <Text numberOfLines={1} style={styles.cardMeta}>
              {kids.length ? words.agents(kids.length + 1) : (agent.model ?? "")}
              {agent.state !== "done" && agent.state !== "running" ? ` · ${words.state[agent.state]}` : ""}
            </Text>
            {elapsed !== null ? <Text style={styles.cardTime}>{formatStepDuration(elapsed)}</Text> : null}
          </View>
        )}
      </Pressable>
    );
  };
  const section = (title: string, agents: ConversationWorkflowAgent[], extra?: React.ReactNode) => (
    <View style={styles.section} accessibilityLabel={title}>
      <Text style={styles.sectionTitle}>
        {title} <Text style={styles.sectionCount}>{agents.length}</Text>
      </Text>
      {agents.map(card)}
      {extra}
    </View>
  );
  return (
    <Screen title={workflow.name ?? words.workflow} onBack={onBack} {...(back ? { backLabel: back } : {})}>
      <View style={styles.header}>
        <View style={[styles.icon, { backgroundColor: withAlpha(colors.pillWorkflow, 0.16) }]}>
          <WorkflowGlyph size={iconSize.md} ink={colors.pillWorkflow} />
        </View>
        <View style={styles.headerText}>
          {workflow.description ? <Text style={styles.description}>{workflow.description}</Text> : null}
          {marks.length ? (
            <View style={styles.phases}>
              {marks.map(({ phase, mark }, index) => (
                <View key={phase.index} style={styles.phaseItem}>
                  {index > 0 ? <ChevronIcon direction="right" size={iconSize.xs} tone="textDisabled" /> : null}
                  <Text
                    style={[
                      styles.phase,
                      mark === "current"
                        ? { borderColor: colors.pillWorkflow, color: colors.textPrimary }
                        : mark === "done"
                          ? styles.phaseDone
                          : null,
                    ]}
                  >
                    {phase.title}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {meta.length ? <Text style={styles.meta}>{meta.join(" · ")}</Text> : null}
        </View>
      </View>
      <WorkflowBar workflow={workflow} />
      {canStop ? (
        <PrimaryButton label={stopping ? words.stopping : words.stop} variant="ghost" disabled={stopping} onPress={stop} />
      ) : null}
      {!workflow.agentsReported ? (
        <Text style={styles.note}>{words.noAgentList}</Text>
      ) : workflow.transcriptsReadable === false ? (
        <Text style={styles.note}>{words.transcriptsUnreadable}</Text>
      ) : null}
      {section(
        words.queued,
        board.queued,
        board.phasesAhead.map((phase) => (
          <View key={`phase:${phase.index}`} style={styles.phaseAhead}>
            <Text style={styles.meta}>{phase.title}</Text>
          </View>
        )),
      )}
      {section(words.runningColumn, board.running)}
      {section(words.done, board.ended)}
      <BottomSheet
        visible={selectedAgent !== undefined}
        onClose={() => setSelected(null)}
        title={selectedAgent?.label ?? ""}
      >
        {selectedAgent ? (
          <AgentSheet
            agent={selectedAgent}
            lane={laneOf(selectedAgent)}
            kids={kidsOf(selectedAgent)}
            cli={cli}
            now={now}
            onOpen={(laneId) => {
              setSelected(null);
              onOpenAgent(laneId);
            }}
          />
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

/** The sheet a card opens: its line in full, then one row per agent, each opening its thread. */
function AgentSheet({
  agent,
  lane,
  kids,
  cli,
  now,
  onOpen,
}: {
  agent: ConversationWorkflowAgent;
  lane: AgentLane | undefined;
  kids: AgentLane[];
  cli: ReturnType<typeof chatThreadCli>;
  now: number;
  onOpen: (laneId: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const line = workflowAgentLine(agent, lane?.report ?? null);
  const elapsed = workflowAgentElapsedMs(agent, now);
  const facts = [agent.model, words.state[agent.state], elapsed !== null && agent.state !== "queued" ? formatStepDuration(elapsed) : null]
    .filter(Boolean)
    .join(" · ");
  const row = (key: string, name: string, meta: string, laneId: string | null) => (
    <Pressable
      key={key}
      accessibilityRole={laneId ? "button" : undefined}
      disabled={!laneId}
      onPress={() => laneId && onOpen(laneId)}
      style={({ pressed }) => [styles.agentRow, pressed ? styles.pressed : null]}
    >
      <CliLogo cli={cli} size={iconSize.md} />
      <View style={styles.agentText}>
        <Text numberOfLines={1} style={styles.agentName}>
          {name}
        </Text>
        <Text numberOfLines={1} style={styles.cardMeta}>
          {meta}
        </Text>
      </View>
      {laneId ? <ChevronIcon direction="right" size={iconSize.xs} tone="textSubtle" /> : null}
    </Pressable>
  );
  return (
    <View style={styles.sheet}>
      {line ? <Text style={styles.sheetLine}>{line}</Text> : null}
      {row(agent.laneId, cli ? harnessName(cli) : words.workflow, facts, lane ? agent.laneId : null)}
      {kids.map((kid) => row(kid.id, kid.task.trim() || laneLabel(kid), kid.status === "running" ? words.state.running : words.state.done, kid.id))}
    </View>
  );
}

/** A segment per agent, done ones in sand, the running ones breathing unless motion is reduced. */
function WorkflowBar({ workflow }: { workflow: ConversationWorkflow }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const breath = useRef(new Animated.Value(1)).current;
  const segments = workflowSegments(workflow);
  const running = segments.includes("running");
  useEffect(() => {
    if (reduced || !running) {
      breath.setValue(1);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, { toValue: 0.45, duration: 700, useNativeDriver: true }),
        Animated.timing(breath, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, running, breath]);
  if (segments.length === 0) return null;
  return (
    <View style={styles.bar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {segments.map((segment, index) =>
        segment === "running" ? (
          <Animated.View
            key={index}
            style={[styles.segment, { backgroundColor: withAlpha(colors.pillWorkflow, 0.45), opacity: breath }]}
          />
        ) : (
          <View
            key={index}
            style={[styles.segment, { backgroundColor: segment === "done" ? colors.pillWorkflow : colors.borderDefault }]}
          />
        ),
      )}
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    header: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
    icon: { width: 36, height: 36, borderRadius: radius.control, alignItems: "center", justifyContent: "center" },
    headerText: { flex: 1, gap: space.xs },
    description: { ...typography.body, color: colors.textDefault },
    phases: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space["2xs"] },
    phaseItem: { flexDirection: "row", alignItems: "center", gap: space["2xs"] },
    phase: {
      ...typography.meta,
      color: colors.textSubtle,
      paddingHorizontal: space.sm,
      borderRadius: radius.chip,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: colors.borderDefault,
      overflow: "hidden",
    },
    phaseDone: { color: colors.textMuted },
    meta: { ...typography.meta, color: colors.textSubtle },
    note: { ...typography.meta, color: colors.textSubtle },
    bar: { flexDirection: "row", gap: space["3xs"], height: 4 },
    segment: { flex: 1, borderRadius: 2 },
    section: { gap: space.xs },
    sectionTitle: { ...typography.body, color: colors.textPrimary, fontWeight: fontWeight.emphasis },
    sectionCount: { color: colors.textSubtle, fontWeight: fontWeight.regular },
    card: {
      gap: space["2xs"],
      padding: space.md,
      ...raisedCard(theme),
    },
    cardQueued: { backgroundColor: "transparent", boxShadow: "none" },
    cardTitle: { ...typography.meta, fontFamily: monoFontFamily, color: colors.textPrimary },
    cardLine: { ...typography.meta, color: colors.textDefault },
    failed: { color: colors.toneError },
    cardAgents: { flexDirection: "row", alignItems: "center", gap: space.xs },
    cardMeta: { ...typography.meta, color: colors.textSubtle, flexShrink: 1 },
    cardTime: { ...typography.meta, color: colors.textSubtle, marginLeft: "auto", fontVariant: ["tabular-nums"] },
    phaseAhead: {
      padding: space.md,
      borderRadius: radius.overlay,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderStyle: "dashed",
      borderColor: colors.borderDefault,
    },
    pressed: { opacity: 0.7 },
    sheet: { gap: space.xs },
    sheetLine: { ...typography.body, color: colors.textDefault, paddingBottom: space.xs },
    agentRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
    agentText: { flex: 1 },
    agentName: { ...typography.body, color: colors.textPrimary },
  });
}
