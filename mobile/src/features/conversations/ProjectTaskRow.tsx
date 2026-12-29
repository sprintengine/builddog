import { useContext } from "react";
import { StyleSheet, Text, View } from "react-native";

import { copy } from "../../../../src/shared/copy";
import { folderNameAmong } from "../../../../src/shared/paths";
import type { ProjectThreadTask } from "../../../../src/shared/project-thread";
import { MarkdownDocument } from "../../components/document/MarkdownDocument";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import type { StepDetailSource } from "./conversationParts";
import { ChatsContext } from "./ChatsContext";
import { QuotedWords } from "./QuoteViews";
import { SentWordsFold } from "./SentWordsFold";

const words = copy.projects.thread;

/** A line of the person's words, as their bubble sets it. */
const SAID_LINE_HEIGHT = 22;

/**
 * The first message of a project's thread, as the two things it holds: what
 * the person said in the project's chat, as theirs, and the task that the
 * project's agent wrote from it, under the project's name, as the desktop
 * draws it (`projectThreadTaskRow.tsx`).
 */
export function ProjectTaskRow({
  task,
  source,
  message,
  onLinkBlocked,
}: {
  task: ProjectThreadTask;
  source: StepDetailSource;
  message: string;
  onLinkBlocked: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { repository } = task;
  const projects = useContext(ChatsContext)?.projects ?? [];
  // Two of a project's folders may have one name, and only the project says so.
  const beside = projects.find((each) => repository !== null && each.repositories.includes(repository))?.repositories ?? [];
  const document = (body: string, key?: string) => (
    <MarkdownDocument key={key} body={body} variant="chat" onLinkBlocked={onLinkBlocked} files={source.files} message={message} />
  );
  return (
    <View style={styles.both}>
      {task.asked.length > 0 ? (
        <View style={styles.asked}>
          {task.asked.map((said, index) => (
            <View key={index} style={styles.said}>
              <SentWordsFold words={said} lineHeight={SAID_LINE_HEIGHT}>
                <QuotedWords text={said} style={styles.saidText} />
              </SentWordsFold>
            </View>
          ))}
          <Text style={styles.meta}>{words.youSaidThisIn(task.project)}</Text>
        </View>
      ) : null}
      <View style={styles.task}>
        <Text style={styles.project}>{task.project}</Text>
        {document(task.task)}
        {repository ? <Text style={styles.meta}>{words.worksIn(folderNameAmong(beside, repository))}</Text> : null}
        {task.buildsOn.length > 0 ? (
          <View>
            <Text style={styles.meta}>{words.buildsOn}</Text>
            {task.buildsOn.map((link) => document(link, link))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    both: { gap: space.xl },
    asked: { alignItems: "flex-end", gap: space.xs },
    said: {
      maxWidth: "84%",
      paddingVertical: space.md,
      paddingHorizontal: space.lg,
      ...raisedControl(theme),
      borderRadius: radius.shell,
    },
    saidText: { ...typography.body, lineHeight: SAID_LINE_HEIGHT, color: colors.textPrimary },
    task: { gap: space.sm, padding: space.lg, borderRadius: radius.overlay, backgroundColor: colors.controlFill },
    project: { ...typography.meta, fontWeight: fontWeight.medium, color: colors.textPrimary },
    meta: { ...typography.meta, color: colors.textMuted },
  });
};
