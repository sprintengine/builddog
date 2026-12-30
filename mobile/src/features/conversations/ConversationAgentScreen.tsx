import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { CliLogo } from "../../components/glyphs/CliLogo";
import { MarkdownDocument } from "../../components/document/MarkdownDocument";
import { PrimaryButton } from "../../components/PrimaryButton";
import { Screen } from "../../components/Screen";
import { StateBlock } from "../../components/StateBlock";
import { WorkingMark } from "../../components/WorkingMark";
import { useNow, useSecondsClock } from "../../components/useNow";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, hitTargetMin, radius, raisedCard, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import {
  agentMessageOffer,
  agentStopOffer,
  agentTypeDescription,
  formatDuration,
  formatElapsed,
  formatTokens,
  laneLabel,
  laneNow,
  laneStatus,
  laneStepCount,
  agentWork,
  directLanes,
  parentRelation,
  type SubagentParent,
} from "./subagentLogic";
import { AgentListRow, WorkRunRow, type StepDetailSource } from "./conversationParts";
import { drawsAsCard } from "./ShownStepCards";
import { workingRunId } from "../../../../packages/conversation-timeline/src/public";
import { PlaceLightProvider, usePlaceLight } from "./placeLight";
import { ParentLink } from "./ParentLink";
import { toolDetailChat } from "./toolOutput";
import { chatThreadCli } from "./launchLogic";
import { ChatDesktopClock, useDesktopClock } from "./desktopClock";
import { useLiveConversation, type LiveConversationKey } from "./liveConversation";
import { copy } from "../../../../src/shared/copy";
import { trimMessageText } from "../../../../src/shared/conversation/messageText";

/**
 * One agent's own thread: what it was sent to do, how it is doing, what it is
 * doing now, the steps it took with what it said between them, and the report
 * it came back with.
 */
export function ConversationAgentScreen({
  conversation,
  laneId,
  item,
  onBack,
  onChat,
  onOpenAgent,
  onOpenParentAgent,
}: {
  conversation: LiveConversationKey;
  laneId: string;
  /** The step that a press in an extension's panel asked for: it is brought into view and lit. */
  item?: string;
  onBack: () => void;
  /** Back to the chat itself, past the list of its agents. */
  onChat: () => void;
  /** One of this agent's own subagents, by the id of the call that spawned it. */
  onOpenAgent: (laneId: string) => void;
  /** The agent that spawned this one, where an agent did. */
  onOpenParentAgent: (laneId: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const live = useLiveConversation(conversation);
  const lane = live?.lanes.find((candidate) => candidate.id === laneId);
  const running = lane?.status === "running";
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const { lit, light } = usePlaceLight({
    offset: () => offset.current,
    scrollTo: (y) => scroll.current?.scrollTo({ y, animated: false }),
    held: () => false,
  });
  const drawn = lane !== undefined;
  useEffect(() => {
    if (item !== undefined && drawn) light(item);
  }, [item, drawn, light]);
  // The seconds count in their own text (RunningFor); the page itself only
  // needs the quieter clock, so it is not drawn again every second.
  const now = useNow(false);
  // Held, so what the agent said is not parsed again for each tick or delta.
  const setNotice = live?.setNotice;
  const onLinkBlocked = useCallback(
    () => setNotice?.(copy.phone.conversations.conversationAgentScreen.thisLinkCannotBeOpened),
    [setNotice],
  );
  const request = live?.request;
  const state = live?.state;
  const images = live?.images ?? null;
  const stepChat = toolDetailChat(conversation.deviceId, conversation.workspaceId, conversation.agentId);
  const source = useMemo<StepDetailSource | null>(
    () =>
      request && setNotice
        ? { request, live: state === "live", onNotice: setNotice, images, chat: stepChat }
        : null,
    [request, state, setNotice, images, stepChat],
  );
  if (!live || !lane || !source)
    return (
      <Screen title={copy.phone.conversations.conversationAgentScreen.subagent} onBack={onBack} backLabel={copy.phone.conversations.conversationAgentScreen.back}>
        <StateBlock
          action={{ label: copy.phone.conversations.conversationAgentScreen.goToTheMainChat, onPress: onChat }}
          title={live ? copy.phone.conversations.conversationAgentScreen.thisSubagentIsInAn : copy.phone.conversations.conversationAgentScreen.openTheChatToFollow}
        />
      </Screen>
    );
  const status = laneStatus(lane, now + live.clockOffset());
  const failure = !running && status.tone === "failed" ? (lane.agent?.error ?? null) : null;
  const description = agentTypeDescription(lane.subagentType, live.agentTypes);
  const steps = laneStepCount(lane);
  const tokens = lane.agent?.usage?.totalTokens;
  const took =
    !running && lane.completedAt !== undefined ? formatDuration(lane.completedAt - lane.startedAt) : "";
  const { blocks, afterSteps } = agentWork(lane, (tool) => drawsAsCard(tool, source));
  const liveRun = running && !afterSteps.length ? workingRunId(blocks, []) : null;
  // Its own summary of what it does; its latest tool only where no line of its steps says that already.
  const current = lane.agent?.progressSummary ?? (liveRun ? "" : laneNow(lane));
  // One of a workflow's agents: no message reaches it and it has no Stop of
  // its own; the workflow's board stops the whole run.
  const workflowAgent = (live.pills.workflows ?? []).some((workflow) =>
    workflow.agents.some((agent) => agent.laneId === lane.id),
  );
  // The agent's own Stop: the chat, its turn and its other agents go on.
  const stop = workflowAgent ? null : agentStopOffer(lane, {
    stopsAgents: live.stopsAgents,
    chatCanStop: live.effectiveThread.capabilities?.stopSubagent === true,
    live: live.state === "live",
    stopping: live.stoppingAgentIds.has(lane.id),
  });
  const stopAgent = () => {
    void live.stopAgent(lane.id).then((result) => {
      if (!result.ok) live.setNotice(result.message);
    });
  };
  // A box only where a message arrives; otherwise the way back to the chat.
  const delivery = agentMessageOffer(lane, {
    messagesAgents: live.messagesAgents,
    chatCanMessage: live.effectiveThread.capabilities?.messageSubagent,
  });
  // Up to whoever spawned it: the agent between, or the chat at the top.
  const parentLane = lane.parentId ? live.lanes.find((candidate) => candidate.id === lane.parentId) : undefined;
  const parent: SubagentParent = parentLane
    ? { kind: "lane", laneId: parentLane.id, name: parentLane.task.trim() || laneLabel(parentLane) }
    : { kind: "chat", agentId: conversation.agentId, name: live.effectiveThread.title, main: true };
  // Its own subagents, never theirs: those are read by going into each.
  const children = directLanes(live.lanes, lane.id);
  // Each arrives whole, so its text tells it from the agent's others.
  const said = (text: string, key: string | number) => (
    <View key={key} style={styles.said}>
      <MarkdownDocument body={text} variant="chat" reply streaming={running} onLinkBlocked={onLinkBlocked} files={live.files} message={`${lane.id}\n${text}`} />
    </View>
  );
  const screen = (
    <PlaceLightProvider value={lit}>
    <Screen
      title={laneLabel(lane)}
      onBack={onBack}
      backLabel={copy.phone.conversations.conversationAgentScreen.back}
      scroller={scroll}
      onScrolled={(y) => {
        offset.current = y;
      }}
    >
      <ParentLink
        relation={parentRelation(parent)}
        name={parent.name}
        onPress={parent.kind === "lane" ? () => onOpenParentAgent(parent.laneId) : onChat}
      />
      <View style={styles.hero}>
        <CliLogo cli={chatThreadCli(live?.effectiveThread)} size={44} />
        <View style={styles.heroText}>
          <Text style={[styles.who, status.tone === "failed" ? styles.errorInk : null]}>
            {laneLabel(lane)} · {running ? copy.phone.conversations.conversationAgentScreen.working : status.text}
          </Text>
          <Text style={styles.task}>{lane.task || copy.phone.conversations.conversationAgentScreen.agent}</Text>
        </View>
      </View>
      {running || took || steps || tokens ? (
        <View style={styles.facts}>
          {running ? (
            <RunningFor since={lane.startedAt} />
          ) : took ? (
            <Text style={styles.fact}>
              <Text style={styles.factValue}>{took}</Text>
            </Text>
          ) : null}
          {steps ? (
            <Text style={styles.fact}>
              {copy.phone.conversations.conversationAgentScreen.stepCount(
                <Text key="count" style={styles.factValue}>
                  {steps}
                </Text>,
                steps,
              )}
            </Text>
          ) : null}
          {tokens ? (
            <Text style={styles.fact}>
              {copy.phone.conversations.conversationAgentScreen.tokenCount(
                <Text key="count" style={styles.factValue}>
                  {formatTokens(tokens).replace(/ tokens$/, "")}
                </Text>,
              )}
            </Text>
          ) : null}
        </View>
      ) : null}
      {stop ? (
        <PrimaryButton
          variant="danger"
          label={stop.label}
          disabled={stop.disabled}
          onPress={stopAgent}
        />
      ) : null}
      {description ? <Text style={styles.meta}>{description}</Text> : null}
      {running && current ? (
        <View style={styles.nowBox}>
          <WorkingMark label={copy.phone.conversations.conversationAgentScreen.agentWorking} />
          <Text style={styles.nowText}>
            <Text style={styles.nowLabel}>{copy.phone.conversations.conversationAgentScreen.now}</Text>
            {current}
          </Text>
        </View>
      ) : null}
      {failure ? <StateBlock body={failure} failed title={copy.phone.conversations.conversationAgentScreen.failedTitle} /> : null}
      {!running && !failure && lane.agent?.error ? <Text style={styles.meta}>{lane.agent.error}</Text> : null}
      <Text accessibilityRole="header" style={styles.group}>{copy.phone.conversations.conversationAgentScreen.steps}</Text>
      {blocks.length ? (
        <View>
          {blocks.map((block) =>
            block.kind === "words" ? (
              said(block.text, block.id)
            ) : (
              <WorkRunRow
                key={block.id}
                tools={block.kind === "run" || block.kind === "reads" ? block.steps : [block.step]}
                live={block.id === liveRun}
                source={source}
              />
            ),
          )}
        </View>
      ) : afterSteps.length ? null : (
        <Text style={styles.meta}>
          {running ? copy.phone.conversations.conversationAgentScreen.noStepsYetItIs : copy.phone.conversations.conversationAgentScreen.itTookNoStepsOf}
        </Text>
      )}
      {afterSteps.map((text, index) => said(text, index))}
      {lane.sent?.map((message) => (
        <View key={message.at} style={styles.sent}>
          <Text style={styles.sentText}>{message.text}</Text>
          <Text style={styles.meta}>{copy.phone.conversations.conversationAgentScreen.sentViaTheMainChat}</Text>
        </View>
      ))}
      {children.length ? (
        <>
          <Text accessibilityRole="header" style={styles.group}>
            {copy.phone.conversations.conversationAgentScreen.subagents(children.length)}
          </Text>
          <View style={styles.children}>
            {children.map((child, index) => (
              <AgentListRow
                key={child.id}
                lane={child}
                now={now}
                first={index === 0}
                cli={chatThreadCli(live.effectiveThread)}
                onOpen={() => onOpenAgent(child.id)}
              />
            ))}
          </View>
        </>
      ) : null}
      {/* A failure is said once, above; its report only where it has other words. */}
      {!running && !(failure && (!lane.report?.trim() || lane.report.trim() === failure.trim())) ? (
        <>
          <Text accessibilityRole="header" style={styles.group}>{copy.phone.conversations.conversationAgentScreen.report}</Text>
          <View style={styles.report}>
            {lane.report?.trim() ? (
              <MarkdownDocument body={lane.report} variant="chat" reply onLinkBlocked={onLinkBlocked} files={live.files} message={`${lane.id}\n${lane.report}`} />
            ) : (
              <Text style={styles.meta}>
                {lane.agent?.state === "unknown"
                  ? copy.phone.conversations.conversationAgentScreen.itRanInTheBackground
                  : copy.phone.conversations.conversationAgentScreen.itCameBackWithNothing}
              </Text>
            )}
          </View>
        </>
      ) : null}
      {workflowAgent ? (
        // One of a workflow's agents: the runtime gives no way to reach it,
        // so its box says so (owner, 2026-12-03).
        <View style={styles.blocked}>
          <Text style={styles.meta}>{copy.panels.agentChat.workflows.cantTakeMessages}</Text>
        </View>
      ) : delivery.kind === "box" ? (
        <AgentMessageBox
          live={live.state === "live"}
          onSend={async (message) => {
            const result = await live.messageAgent(lane.id, message);
            if (!result.ok) live.setNotice(result.message);
            return result.ok;
          }}
        />
      ) : (
        <View style={styles.blocked}>
          <Text style={styles.sentText}>{copy.phone.conversations.conversationAgentScreen.toReachThisSubagentSpeak}</Text>
          <Text style={styles.meta}>{delivery.why}</Text>
          <PrimaryButton label={copy.phone.conversations.conversationAgentScreen.goToTheMainChat} onPress={onChat} variant="secondary" />
        </View>
      )}
    </Screen>
    </PlaceLightProvider>
  );
  return <ChatDesktopClock chat={live}>{screen}</ChatDesktopClock>;
}

/** The box under an agent: words only, since they go through the chat's model. */
function AgentMessageBox({ live, onSend }: { live: boolean; onSend: (message: string) => Promise<boolean> }) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    const message = trimMessageText(draft);
    if (!message || sending) return;
    setSending(true);
    if (await onSend(message)) setDraft("");
    setSending(false);
  };
  return (
    <View style={styles.box}>
      <TextInput
        accessibilityLabel={copy.phone.conversations.conversationAgentScreen.messageThisSubagent}
        multiline
        value={draft}
        onChangeText={setDraft}
        placeholder={copy.phone.conversations.conversationAgentScreen.sendAMessage}
        placeholderTextColor={colors.textMuted}
        style={styles.input}
      />
      <PrimaryButton label={copy.phone.conversations.conversationAgentScreen.send} disabled={!live || !draft.trim() || sending} onPress={() => void send()} />
    </View>
  );
}

/** "1m 4s so far" while the agent runs, ticking on its own. */
function RunningFor({ since }: { since: number }) {
  const styles = useThemedStyles(createStyles);
  const ahead = useDesktopClock();
  const now = useSecondsClock(true) + ahead();
  return (
    <Text style={styles.fact}>
      {copy.phone.conversations.conversationAgentScreen.soFar(
        <Text key="elapsed" style={styles.factValue}>
          {formatElapsed(now - since)}
        </Text>,
      )}
    </Text>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    meta: { ...typography.meta, color: colors.textMuted },
    errorInk: { color: colors.toneError },
    hero: { flexDirection: "row", alignItems: "center", gap: space.lg },
    heroText: { flex: 1, gap: space["3xs"] },
    who: { ...typography.meta, color: colors.textSubtle },
    task: { ...typography.title, fontSize: 18, lineHeight: 24, color: colors.textPrimary },
    facts: { flexDirection: "row", flexWrap: "wrap", gap: space.xl },
    fact: { ...typography.meta, color: colors.textMuted, fontVariant: ["tabular-nums"] },
    factValue: { fontWeight: fontWeight.emphasis, color: colors.textPrimary },
    nowBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingVertical: space.sm,
      paddingHorizontal: space.lg,
      borderRadius: radius.overlay,
      backgroundColor: colors.toneGoodSoft,
    },
    nowText: { ...typography.meta, fontSize: 13.5, color: colors.textDefault, flexShrink: 1 },
    nowLabel: { fontWeight: fontWeight.emphasis, color: colors.toneGood },
    group: { ...typography.meta, fontWeight: fontWeight.medium, color: colors.textSubtle, marginTop: space.sm },
    said: {
      borderLeftWidth: 2,
      borderLeftColor: colors.borderDefault,
      paddingLeft: space.lg,
      marginLeft: space.xs,
      marginVertical: space.xs,
    },
    sent: {
      alignSelf: "flex-end",
      maxWidth: "90%",
      gap: space.xs,
      padding: space.lg,
      ...raisedControl(theme),
      borderRadius: radius.overlay,
    },
    sentText: { ...typography.meta, fontSize: 13.5, color: colors.textDefault },
    blocked: {
      gap: space.sm,
      padding: space.lg,
      borderRadius: radius.overlay,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.borderDefault,
    },
    box: {
      gap: space.sm,
      padding: space.lg,
      ...raisedCard(theme),
    },
    input: { ...typography.meta, fontSize: 15, color: colors.textPrimary, minHeight: hitTargetMin },
    children: {
      ...raisedCard(theme),
      overflow: "hidden",
    },
    report: {
      padding: space.lg,
      ...raisedCard(theme),
    },
  });
};
