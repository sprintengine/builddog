import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { ConversationCommand, ConversationRequestDecision } from "../../../../packages/conversation-protocol/src/public";
import { CircleButton } from "../../components/CircleButton";
import { CheckIcon, ChevronIcon, CliLogo, iconSize } from "../../components/glyphs";
import { MarkdownDocument } from "../../components/document/MarkdownDocument";
import { SourceBlock } from "../../components/document/SourceBlock";
import { haptics } from "../../components/haptics";
import { PrimaryButton } from "../../components/PrimaryButton";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { hitTargetMin, radius, raisedCard, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import type { ReplyFiles } from "../../components/document/replyFiles";
import { questionAnswers, questionStep } from "./questionStepLogic";
import { keepRequestDraft, requestDraft, requestDraftSent } from "./requestDrafts";
import { recordValue, stringValue } from "./conversationLogic";
import { DisclosureLine } from "./conversationParts";
import { requestFacts, requestTool } from "./requestFacts";
import { parseOptionLabel, type PendingRequest } from "../../../../packages/conversation-timeline/src/public";
import { copy as appCopy } from "../../../../src/shared/copy";

// What a chat waits on: a permission or a plan above the composer, and a
// question at the end of the conversation.

const askerWords = appCopy.panels.agentChat.subagentRequests;

type RequestPager = { index: number; count: number; onGo: (index: number) => void };

/** A subagent that asks, on a card in the chat that started it: its name opens it. */
export type RequestAsker = {
  name: string;
  cli: string | null;
  /** The machine it runs on, when that is not the chat's. */
  machine?: string;
  onOpen?: () => void;
};

/** Who asks, or asked: "Question from", its harness's logo and its name. */
export function AskerLine({ asker, lead }: { asker: RequestAsker; lead: string }) {
  const styles = useThemedStyles(createStyles);
  const on = asker.machine ? askerWords.onMachine(asker.machine) : null;
  return (
    <Pressable
      accessibilityLabel={[lead, asker.name, on].filter(Boolean).join(" ")}
      accessibilityRole={asker.onOpen ? "link" : "text"}
      disabled={!asker.onOpen}
      hitSlop={space.sm}
      onPress={asker.onOpen}
      style={({ pressed }) => (pressed ? styles.askerPressed : null)}
    >
      <View style={styles.asker}>
        <Text style={[styles.meta, styles.askerLead]}>{lead}</Text>
        <CliLogo cli={asker.cli} size={iconSize.sm} />
        <Text numberOfLines={1} style={[styles.askerName, asker.onOpen ? styles.askerLink : null]}>
          {asker.name}
        </Text>
      </View>
      {/* On a line of its own: beside the name, a phone has room for neither. */}
      {on ? (
        <Text numberOfLines={1} style={styles.meta}>
          {on}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** A request card's head: what is asked for, and the steps between several requests. */
function RequestHead({ title, pager, asker }: { title: string; pager?: RequestPager; asker?: RequestAsker }) {
  const styles = useThemedStyles(createStyles);
  if (asker) return <AskerLine asker={asker} lead={title} />;
  return (
    <View style={styles.requestHead}>
      <Text accessibilityRole="header" style={styles.requestTitle}>
        {title}
      </Text>
      {pager ? (
        <>
          <CircleButton
            disabled={pager.index === 0}
            icon={<ChevronIcon direction="left" size={iconSize.sm} tone="textPrimary" />}
            label={appCopy.phone.conversations.conversationScreen.previousRequest}
            onPress={() => pager.onGo(pager.index - 1)}
            size={32}
          />
          <Text style={styles.requestCount}>
            {pager.index + 1} / {pager.count}
          </Text>
          <CircleButton
            disabled={pager.index >= pager.count - 1}
            icon={<ChevronIcon direction="right" size={iconSize.sm} tone="textPrimary" />}
            label={appCopy.phone.conversations.conversationScreen.nextRequest}
            onPress={() => pager.onGo(pager.index + 1)}
            size={32}
          />
        </>
      ) : null}
    </View>
  );
}

export function PendingCard({
  pending,
  command,
  enabled,
  agentName,
  error,
  plans,
  onOpenPlan,
  onBypass,
  pager,
  chat,
  files,
  onLinkBlocked,
  onFieldTouch,
  gone = false,
  onWriteMessage,
  asker,
}: {
  /** The subagent that asks, on a card in the chat that started it. */
  asker?: RequestAsker;
  /** The chat it is in, which its half-written answer is kept under. */
  chat: string;
  /** Opens the files that the question or the plan links to. */
  files?: ReplyFiles | null;
  onLinkBlocked: () => void;
  /** A finger went down in an answer's field. */
  onFieldTouch?: () => void;
  /** Nothing waits for the answer any more (`requestIsGone`), so none is offered. */
  gone?: boolean;
  /** Goes to the message box, which is the way on from a request that is gone. */
  onWriteMessage?: () => void;
  pending: PendingRequest;
  command: (input: ConversationCommand) => boolean;
  enabled: boolean;
  agentName: string;
  /** Why the desktop refused the last answer to this request. */
  error?: string;
  /** The desktop takes `resolvePlan`, so a plan is answered as a plan. */
  plans: boolean;
  onOpenPlan?: () => void;
  /** Allows this request and switches the chat to bypass; absent where that is not on offer. */
  onBypass?: () => void;
  /** Where this request stands among several that wait, and the way to the others. */
  pager?: RequestPager;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  // The request as the shared projection read it off its event.
  const p = pending.entry;
  const [kept] = useState(() => requestDraft(chat, pending.id));
  const [picks, setPicks] = useState<Record<string, string[]>>(kept?.picks ?? {});
  const [freeText, setFreeText] = useState<Record<string, string>>(kept?.freeText ?? {});
  // The part of a several-part question on show. The card is keyed by the
  // request, so a new question starts again at its first part.
  const [questionIndex, setQuestionIndex] = useState(kept?.part ?? 0);
  const question = p.requestKind === "question";
  useEffect(() => {
    if (question) keepRequestDraft(chat, pending.id, { picks, freeText, part: questionIndex });
  }, [question, chat, pending.id, picks, freeText, questionIndex]);
  const scroll = useRef<ScrollView>(null);
  const questions = Array.isArray(p.questions)
    ? p.questions.map(recordValue)
    : [];
  const labels = questions.map((question) => stringValue(question.question));
  const answers = questionAnswers(labels, picks, freeText);
  const step = questionStep({
    step: questionIndex,
    answers: labels.map((label) => answers[label]),
    header: stringValue(questions[Math.min(questionIndex, questions.length - 1)]?.header),
  });
  const goToPart = (index: number) => {
    setQuestionIndex(index);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const resolve = (decision: ConversationRequestDecision) =>
    command({ kind: "resolveApproval", requestId: pending.id, decision });
  // A plan's own answer where the desktop takes one; otherwise a plan is
  // answered as an approval (`once` carries it out).
  const answerPlan = (approve: boolean) =>
    plans
      ? command({ kind: "resolvePlan", requestId: pending.id, decision: approve ? "approve" : "reject" })
      : resolve(approve ? "once" : "deny");
  const words = appCopy.phone.conversations.conversationScreen;
  const facts = requestFacts(p.input);
  const asked = stringValue(p.summary) || stringValue(p.action);
  const tool = requestTool(p.action, asked);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The answer on its way: its button says so until the card goes, or until
  // the desktop refuses it and the card can be answered again.
  const [pressed, setPressed] = useState<string | null>(null);
  useEffect(() => {
    if (enabled) setPressed(null);
  }, [enabled]);
  const answering = enabled || error ? null : pressed;
  const press = (answer: string, send: () => boolean) => {
    if (answer === "deny") haptics.warning();
    else haptics.success();
    if (send()) setPressed(answer);
  };
  // Over the answers rather than under them, where the last one tried is about
  // to be tried again.
  const failure = error ? (
    <Text accessibilityRole="alert" style={styles.cardError}>
      {error}
    </Text>
  ) : null;
  const writeMessage = onWriteMessage ? <PrimaryButton label={words.writeAMessage} onPress={onWriteMessage} /> : null;
  // A plan is read on its own page; the dock only asks for the decision.
  if (p.requestKind === "plan")
    return (
      <View style={styles.requestCard}>
        <RequestHead asker={asker} pager={pager} title={asker ? askerWords.planFrom : appCopy.phone.conversations.conversationScreen.reviewThePlan} />
        {gone ? null : (
          <Text style={styles.requestText}>
            {appCopy.phone.conversations.conversationScreen.willStartOnItOnce(agentName)}
          </Text>
        )}
        {p.originAgentId ? (
          <Text style={styles.meta}>{appCopy.phone.conversations.conversationScreen.requestedByASubagent}</Text>
        ) : null}
        {onOpenPlan ? null : (
          <View style={styles.planInline}>
            <ScrollView>
              <MarkdownDocument body={stringValue(p.plan)} variant="chat" onLinkBlocked={onLinkBlocked} files={files} message={pending.id} />
            </ScrollView>
          </View>
        )}
        {failure}
        {gone ? (
          <View style={styles.requestAnswers}>
            {writeMessage}
            {onOpenPlan ? <PrimaryButton label={words.openPlan} variant="secondary" onPress={onOpenPlan} /> : null}
          </View>
        ) : (
        <View style={styles.requestAnswers}>
          <PrimaryButton
            label={words.approvePlan}
            busy={answering === "approve"}
            disabled={!enabled}
            onPress={() => press("approve", () => answerPlan(true))}
          />
          <View style={styles.requestPair}>
            {onOpenPlan ? (
              <View style={styles.grow}>
                <PrimaryButton label={words.openPlan} variant="secondary" onPress={onOpenPlan} />
              </View>
            ) : null}
            <View style={styles.grow}>
              <PrimaryButton
                label={words.deny}
                variant="danger"
                busy={answering === "deny"}
                disabled={!enabled}
                onPress={() => press("deny", () => answerPlan(false))}
              />
            </View>
          </View>
        </View>
        )}
      </View>
    );
  return (
    <View style={styles.requestCard}>
      <RequestHead
        pager={pager}
        asker={asker}
        title={
          asker
            ? p.requestKind === "question"
              ? askerWords.questionFrom
              : askerWords.permissionFor
            : p.requestKind === "question"
            ? appCopy.phone.conversations.conversationScreen.yourInputIsNeeded
            : appCopy.phone.conversations.conversationScreen.permissionNeeded
        }
      />
      {/* What is asked scrolls; the answers under it are always in sight. A
          question is part of the conversation, which scrolls for it. */}
      <ScrollView
        ref={scroll}
        scrollEnabled={p.requestKind !== "question"}
        style={p.requestKind === "question" ? null : styles.requestBody}
        contentContainerStyle={[styles.requestBodyContent, gone ? styles.requestBodyGone : null]} keyboardShouldPersistTaps="handled">
      {/* A question's summary is one of its questions, which the part below
          already says; above a later part it named the first part instead. */}
      {p.requestKind === "question" ? null : (
        <Text style={styles.requestText}>
          {asked}
        </Text>
      )}
      {p.requestKind !== "question" && tool ? <Text style={styles.meta}>{tool}</Text> : null}
      {p.originAgentId ? (
        <Text style={styles.meta}>{appCopy.phone.conversations.conversationScreen.requestedByASubagent}</Text>
      ) : null}
      {p.requestKind === "question" ? null : facts.command ? (
        // A command is read as the command, wrapped: as JSON its one long
        // string ran off the card's edge with nothing to say it went on.
        <View style={styles.commandBox}>
          <View style={styles.commandBody}>
            <Text selectable style={styles.commandText}>
              {facts.command}
            </Text>
          </View>
        </View>
      ) : (
        <>
          {facts.target && !asked.includes(facts.target) ? (
            <Text selectable style={styles.commandText}>
              {facts.target}
            </Text>
          ) : null}
          {facts.details ? (
            <>
              <DisclosureLine open={detailsOpen} onToggle={setDetailsOpen} label={words.requestDetails}>
                <Text style={styles.meta}>{words.requestDetails}</Text>
              </DisclosureLine>
              {detailsOpen ? <SourceBlock content={facts.details} language="json" /> : null}
            </>
          ) : null}
        </>
      )}
      {p.requestKind === "question" ? (
        <>
          {questions.slice(step.index, step.index + 1).map((question) => {
            const label = stringValue(question.question);
            const options = Array.isArray(question.options)
              ? question.options.map(recordValue)
              : [];
            return (
              <View key={`${step.index}:${label}`} style={styles.message}>
                {step.meta ? <Text style={styles.meta}>{step.meta}</Text> : null}
                <MarkdownDocument body={label} variant="chat" onLinkBlocked={onLinkBlocked} files={files} message={pending.id} />
                {options.length > 1 ? (
                  <Text style={styles.meta}>{question.multiSelect ? words.chooseAny : words.chooseOne}</Text>
                ) : null}
                {options.map((option) => {
                  const answer = stringValue(option.label);
                  const selected = (picks[label] ?? []).includes(answer);
                  return (
                    <Pressable
                      key={answer}
                      accessibilityRole={
                        question.multiSelect ? "checkbox" : "radio"
                      }
                      accessibilityState={{
                        checked: selected,
                        disabled: !enabled,
                      }}
                      disabled={!enabled}
                      style={[styles.option, selected && styles.selected]}
                      onPress={() =>
                        setPicks((previous) => {
                          const picked = previous[label] ?? [];
                          return {
                            ...previous,
                            [label]: question.multiSelect
                              ? selected
                                ? picked.filter((entry) => entry !== answer)
                                : [...picked, answer]
                              : selected
                                ? []
                                : [answer],
                          };
                        })
                      }
                    >
                      <View
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                        style={[styles.mark, question.multiSelect ? styles.markMany : null, selected ? styles.markOn : null]}
                      >
                        {selected ? <CheckIcon size={iconSize.xs - 2} tone="textPrimary" /> : null}
                      </View>
                      <View style={styles.optionWords}>
                        <Text style={styles.text}>
                          {parseOptionLabel(answer).text}
                          {parseOptionLabel(answer).recommended ? (
                            <Text style={styles.recommended}>{`  ${appCopy.panels.agentChat.pendingDock.recommended}`}</Text>
                          ) : null}
                        </Text>
                        {option.description ? <Text style={styles.meta}>{stringValue(option.description)}</Text> : null}
                      </View>
                    </Pressable>
                  );
                })}
                {question.allowFreeText !== false ? (
                  <TextInput
                    accessibilityLabel={appCopy.phone.conversations.conversationScreen.answer(label)}
                    editable={enabled}
                    multiline
                    onTouchStart={onFieldTouch}
                    // The conversation scrolls, and the field grows in it.
                    scrollEnabled={false}
                    value={freeText[label] ?? ""}
                    onChangeText={(value) =>
                      setFreeText((previous) => ({
                        ...previous,
                        [label]: value,
                      }))
                    }
                    placeholder={appCopy.phone.conversations.conversationScreen.yourAnswer}
                    placeholderTextColor={colors.textSubtle}
                    style={styles.answer}
                  />
                ) : null}
              </View>
            );
          })}
        </>
      ) : null}
      </ScrollView>
      {failure}
      {gone ? (
        writeMessage
      ) : p.requestKind === "question" ? (
          <View style={styles.requestPair}>
            {step.back ? (
              <PrimaryButton
                label={appCopy.phone.conversations.conversationScreen.back}
                variant="secondary"
                disabled={!enabled}
                onPress={() => goToPart(step.index - 1)}
              />
            ) : null}
            <PrimaryButton
              label={appCopy.phone.conversations.conversationScreen.dismiss}
              variant="ghost"
              disabled={!enabled}
              busy={answering === "deny"}
              onPress={() => press("deny", () => resolve("deny"))}
            />
            <View style={styles.grow}>
              <PrimaryButton
                label={step.label}
                busy={answering === "submit"}
                disabled={!enabled || !step.primaryEnabled}
                onPress={() => {
                  if (step.primary === "next") goToPart(step.index + 1);
                  else
                    press("submit", () => {
                      const sent = command({ kind: "answerQuestion", requestId: pending.id, answers });
                      if (sent) requestDraftSent(chat, pending.id);
                      return sent;
                    });
                }}
              />
            </View>
          </View>
      ) : (
        <View style={styles.requestAnswers}>
          <View style={styles.requestPair}>
            <View style={styles.grow}>
              <PrimaryButton
                label={words.deny}
                variant="danger"
                busy={answering === "deny"}
                disabled={!enabled}
                onPress={() => press("deny", () => resolve("deny"))}
              />
            </View>
            <View style={styles.grow}>
              <PrimaryButton
                label={words.allowOnce}
                busy={answering === "once"}
                disabled={!enabled}
                onPress={() => press("once", () => resolve("once"))}
              />
            </View>
          </View>
          {/* Not offered when the desktop says the request cannot be
              remembered: a compound shell command cannot be, and the button
              only ever came back with "This request can only be allowed
              once." A request that says nothing is offered the button. */}
          {p.rememberable !== false && p.suppressAlwaysAllowRule !== true && p.defaultToNo !== true ? (
            <PrimaryButton
              label={stringValue(p.rememberLabel) || words.allowForThisConversation}
              variant="secondary"
              busy={answering === "remember"}
              disabled={!enabled}
              onPress={() => press("remember", () => resolve("conversation"))}
            />
          ) : null}
          {onBypass ? (
            <PrimaryButton
              label={words.bypassPermissions}
              accessibilityLabel={words.allowThenBypassPermissionsFor}
              variant="secondary"
              busy={answering === "bypass"}
              disabled={!enabled}
              onPress={() =>
                press("bypass", () => {
                  onBypass();
                  return true;
                })
              }
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    message: { gap: space.sm },
    text: { ...typography.body, color: colors.textPrimary },
    meta: { ...typography.meta, color: colors.textMuted },
    commandBox: {
      ...raisedControl(theme),
      borderRadius: radius.overlay,
      overflow: "hidden",
    },
    commandBody: { paddingHorizontal: space.lg, paddingVertical: space.sm },
    commandText: { fontFamily: monoFontFamily, fontSize: 12.5, lineHeight: 19, color: colors.textDefault },
    grow: { flex: 1 },
    cardError: { ...typography.meta, color: colors.toneError },
    // A request is what a chat waits on, so it is the brightest and highest
    // thing on the screen, with its answers stacked at the card's full width.
    requestCard: {
      gap: space.lg,
      padding: space.xl,
      ...raisedCard(theme),
      borderRadius: radius.composer,
      boxShadow: depth.float,
    },
    asker: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32 },
    askerLead: { flexShrink: 0 },
    askerPressed: { opacity: 0.6 },
    askerName: { ...typography.meta, flexShrink: 1, color: colors.textPrimary },
    askerLink: { textDecorationLine: "underline" },
    recommended: { ...typography.meta, color: colors.textMuted },
    requestHead: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 32 },
    requestTitle: {
      flex: 1,
      ...typography.heading,
      fontSize: 17,
      lineHeight: 22,
      color: colors.textPrimary,
    },
    requestCount: { ...typography.meta, color: colors.textMuted, fontVariant: ["tabular-nums"] },
    requestText: { ...typography.body, color: colors.textDefault },
    requestBody: { flexGrow: 0, maxHeight: 220 },
    requestBodyContent: { gap: space.md },
    requestBodyGone: { opacity: 0.5 },
    requestAnswers: { gap: space.sm },
    requestPair: { flexDirection: "row", gap: space.sm },
    planInline: { maxHeight: 240 },
    option: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.md,
      padding: space.md,
      ...raisedControl(theme),
      borderRadius: radius.control,
    },
    optionWords: { flex: 1, minWidth: 0 },
    // One of several, or any of them: a ring, or a box, that takes a check.
    mark: {
      width: 20,
      height: 20,
      marginTop: space["3xs"],
      borderWidth: 1.5,
      borderColor: colors.buttonOutline,
      borderRadius: radius.chip,
      alignItems: "center",
      justifyContent: "center",
    },
    markMany: { borderRadius: radius.control },
    markOn: { borderColor: colors.borderFocus },
    // The fill alone was a shade off the card's own, too close to read as a
    // pick at a glance; the focus ring's green says it.
    selected: {
      backgroundColor: colors.bgSelected,
      borderColor: colors.borderFocus,
    },
    answer: {
      ...typography.body,
      color: colors.textPrimary,
      ...raisedControl(theme),
      borderRadius: radius.control,
      padding: space.md,
      minHeight: hitTargetMin,
      textAlignVertical: "top",
    },
  });
};
