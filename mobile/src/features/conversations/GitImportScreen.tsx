import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Card, CardRow } from "../../components/Card";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useListContentStyle, useScreenBottomInset } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import type { CloneProgress, VersionControlRepository } from "../../../../packages/studio-protocol/src/public";
import { monoFontFamily } from "../../theme/fonts";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, space, typography, type Theme } from "../../theme/tokens";
import { useChats } from "./ChatsContext";
import { folderName } from "./folderPickLogic";
import {
  cloneOutcome,
  cloneProgressShare,
  cloneRequest,
  describeCloneProgress,
  filterRepositories,
  newCloneId,
  repositoryAge,
  repositorySource,
  shouldReadMore,
  typedSource,
  type CloneSource,
  type GitHubAccount,
} from "./gitImportLogic";
import { copy } from "../../../../src/shared/copy";

const words = copy.phone.conversations.gitImportScreen;

type Listing =
  | { state: "loading" }
  | { state: "listed"; repositories: VersionControlRepository[]; more: boolean; pages: number; reading: boolean }
  | { state: "failed" };

type SignIn = { state: "idle" } | { state: "starting" } | { state: "waiting"; code: string | null };

type Clone =
  | { state: "idle" }
  | { state: "cloning"; name: string; progress: CloneProgress | null }
  | { state: "problem"; message: string; existing: { path: string; name: string } | null };

/**
 * Import from Git: a repository cloned onto a desktop from the phone, as the
 * desktop's own New chat clones one, and New opened on the clone. A URL is
 * pasted in the field at the top, or one of the person's GitHub repositories
 * on that desktop is tapped. Typing in the field also narrows the list.
 *
 * The list is what the desktop's `gh` reaches. Where `gh` is signed out, one
 * line offers to sign it in: the sign-in runs on the desktop, and its page
 * opens in this phone's browser. Where `gh` is not there, or the list cannot
 * be read, nothing is listed and nothing is said, and a pasted URL still
 * clones.
 *
 * The clone goes into the desktop's folder for new projects, in a folder
 * named after the repository, which the line at the foot says.
 */
export function GitImportScreen({
  deviceId,
  desktopName,
  onBack,
  onCloned,
}: {
  deviceId: string;
  desktopName: string;
  onBack: () => void;
  /** The clone is on the desktop at this full path, or the person chose the clone that was already there. */
  onCloned: (clone: { path: string; name: string }) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const contentStyle = useListContentStyle();
  const bottomInset = useScreenBottomInset();
  const { apiFor, desktops } = useChats();
  const api = apiFor(deviceId);
  const offers = desktops.find((desktop) => desktop.deviceId === deviceId)?.gitImport ?? {
    listRepositories: false,
    signIn: false,
  };
  const [text, setText] = useState("");
  // The typed text's problem is said only once the person has tried to clone it.
  const [tried, setTried] = useState(false);
  const [parent, setParent] = useState<{ state: "loading" } | { state: "known"; path: string } | { state: "unknown" }>({
    state: "loading",
  });
  const [account, setAccount] = useState<GitHubAccount | "checking">(offers.listRepositories ? "checking" : "absent");
  const [accountRead, setAccountRead] = useState(0);
  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [signIn, setSignIn] = useState<SignIn>({ state: "idle" });
  const [signInProblem, setSignInProblem] = useState<string | null>(null);
  const [clone, setClone] = useState<Clone>({ state: "idle" });
  const live = useRef(true);
  // Set from the first tap until the clone ends: two taps in one frame would clone twice.
  const cloning = useRef(false);
  // The sign-in still waiting on the desktop, which leaving the screen stops.
  const waitingSignIn = useRef<string | null>(null);

  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      const waiting = waitingSignIn.current;
      waitingSignIn.current = null;
      if (waiting) void apiRef.current?.cancelSignIn(waiting);
    };
  }, []);

  useEffect(() => {
    if (!api) return;
    let current = true;
    void api.readDefaultProjectParent().then((answer) => {
      if (!current) return;
      setParent(answer.ok && answer.data ? { state: "known", path: answer.data } : { state: "unknown" });
    });
    return () => {
      current = false;
    };
  }, [api]);

  const listRepositories = offers.listRepositories;
  useEffect(() => {
    if (!api || !listRepositories) {
      setAccount("absent");
      return;
    }
    let current = true;
    setAccount("checking");
    void api.readGitHubAccount().then((answer) => {
      if (current) setAccount(answer.ok && answer.data ? answer.data : "absent");
    });
    return () => {
      current = false;
    };
  }, [api, listRepositories, accountRead]);

  const readPage = useCallback(
    async (page: number) => {
      if (!api) return;
      if (page > 1) setListing((now) => (now.state === "listed" ? { ...now, reading: true } : now));
      const answer = await api.listRepositories(page);
      if (!live.current) return;
      setListing((now) => {
        if (!answer.ok || !answer.data) {
          // A first page that cannot be read lists nothing; a later one ends the reading where it is.
          return now.state === "listed" && page > 1 ? { ...now, more: false, reading: false } : { state: "failed" };
        }
        const before = now.state === "listed" && page > 1 ? now.repositories : [];
        return {
          state: "listed",
          repositories: [...before, ...answer.data.repositories],
          more: answer.data.more,
          pages: page,
          reading: false,
        };
      });
    },
    [api],
  );

  useEffect(() => {
    if (account !== "signed-in") return;
    setListing({ state: "loading" });
    void readPage(1);
  }, [account, readPage]);

  const shown = listing.state === "listed" ? filterRepositories(listing.repositories, text) : [];
  const readMore =
    listing.state === "listed" &&
    !listing.reading &&
    shouldReadMore({ text, shown: shown.length, more: listing.more, pages: listing.pages });
  const nextPage = listing.state === "listed" ? listing.pages + 1 : 1;
  useEffect(() => {
    if (readMore) void readPage(nextPage);
  }, [readMore, nextPage, readPage]);

  const startSignIn = async () => {
    if (!api || signIn.state !== "idle") return;
    setSignIn({ state: "starting" });
    setSignInProblem(null);
    const started = await api.startGitHubSignIn();
    if (!live.current) return;
    if (!started.ok || !started.data) {
      setSignIn({ state: "idle" });
      setSignInProblem(started.message ?? copy.phone.api.tailnetWorkspaces.theDesktopDidNotAnswer);
      return;
    }
    const { id, url, code } = started.data;
    waitingSignIn.current = id;
    setSignIn({ state: "waiting", code });
    void Linking.openURL(url).catch(() => undefined);
    const done = await api.waitForSignIn(id);
    if (waitingSignIn.current === id) waitingSignIn.current = null;
    if (!live.current) return;
    setSignIn({ state: "idle" });
    if (!done.ok) setSignInProblem(done.message ?? copy.phone.api.tailnetWorkspaces.theDesktopDidNotAnswer);
    // Read again either way: a wait that was cut off may still have ended in a sign-in.
    setAccountRead((count) => count + 1);
  };

  const parentPath = parent.state === "known" ? parent.path : null;
  const typed = typedSource(text);

  const cloneFrom = async (source: CloneSource) => {
    if (!api || !parentPath || cloning.current) return;
    cloning.current = true;
    const input = cloneRequest(source, parentPath, newCloneId());
    setClone({ state: "cloning", name: input.folderName, progress: null });
    try {
      const answer = await api.cloneRepository(input, (progress) => {
        if (live.current) setClone((now) => (now.state === "cloning" ? { ...now, progress } : now));
      });
      if (!live.current) return;
      if (!answer.ok || !answer.data) {
        setClone({
          state: "problem",
          message: answer.message ?? copy.phone.api.tailnetWorkspaces.theDesktopDidNotAnswer,
          existing: null,
        });
        return;
      }
      const outcome = cloneOutcome(answer.data);
      if (outcome.kind === "cloned") {
        setClone({ state: "idle" });
        onCloned({ path: outcome.path, name: input.folderName });
      } else if (outcome.kind === "exists") {
        setClone({
          state: "problem",
          message: outcome.message,
          existing: { path: outcome.path, name: folderName(outcome.path) },
        });
      } else if (outcome.kind === "failed") {
        setClone({ state: "problem", message: outcome.message, existing: null });
      } else {
        setClone({ state: "idle" });
      }
    } finally {
      cloning.current = false;
    }
  };

  const submit = () => {
    if (typed.kind === "source") void cloneFrom(typed.source);
    // Text that names rows here is a filter; anything else was meant as an address.
    else if (typed.kind === "invalid" && shown.length === 0) setTried(true);
  };

  const busy = clone.state === "cloning";
  const canClone = !!api && !!parentPath && !busy;
  const share = clone.state === "cloning" ? cloneProgressShare(clone.progress) : null;

  return (
    <ScreenFrame backLabel={words.cancel} onBack={onBack} title={words.importFromGit}>
      <ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
        <Card>
          <TextInput
            accessibilityLabel={words.repositoryURL}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            editable={!busy}
            keyboardType="url"
            onChangeText={(next) => {
              setText(next);
              setTried(false);
              if (clone.state === "problem") setClone({ state: "idle" });
            }}
            onSubmitEditing={submit}
            placeholder={words.pasteARepositoryURL}
            placeholderTextColor={colors.textSubtle}
            returnKeyType="go"
            style={styles.input}
            value={text}
          />
        </Card>
        {tried && typed.kind === "invalid" ? <Text style={styles.problem}>{typed.error}</Text> : null}
        {clone.state === "problem" ? <Text style={styles.problem}>{clone.message}</Text> : null}
        {clone.state === "problem" && clone.existing ? (
          <PrimaryButton
            label={words.openTheFolder(clone.existing.name)}
            onPress={() => onCloned(clone.existing!)}
            variant="secondary"
          />
        ) : null}
        {clone.state === "cloning" ? (
          <Card>
            <View
              accessibilityLabel={words.cloning(clone.name)}
              accessibilityRole="progressbar"
              accessibilityValue={share === null ? undefined : { min: 0, max: 100, now: share }}
              style={styles.progress}
            >
              <Text numberOfLines={1} style={styles.progressName}>
                {words.cloning(clone.name)}
              </Text>
              <Text numberOfLines={1} style={styles.progressDetail}>
                {describeCloneProgress(clone.progress)}
              </Text>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${share ?? 0}%` }]} />
              </View>
            </View>
          </Card>
        ) : typed.kind === "source" ? (
          <PrimaryButton disabled={!canClone} label={words.clone} onPress={submit} />
        ) : null}
        {busy ? null : account === "checking" || (account === "signed-in" && listing.state === "loading") ? (
          <SkeletonRows label={words.readingTheRepositories} />
        ) : account === "signed-in" && shown.length > 0 ? (
          <Card variant="list">
            {shown.map((repository, index) => {
              const age = repositoryAge(repository.updatedAt, Date.now());
              return (
                <CardRow
                  accessibilityLabel={words.repositoryChanged(repository.fullName, age)}
                  disabled={!canClone}
                  first={index === 0}
                  key={repository.fullName}
                  meta={
                    <Text numberOfLines={1} style={styles.fullName}>
                      {repository.fullName}
                    </Text>
                  }
                  onPress={() => void cloneFrom(repositorySource(repository))}
                  title={repository.name}
                  {...(age ? { trailing: age } : {})}
                />
              );
            })}
          </Card>
        ) : account === "signed-out" && offers.signIn ? (
          <View style={styles.signIn}>
            {signIn.state === "waiting" ? (
              <Text style={styles.signInWaiting}>
                {signIn.code ? words.enterCodeOnThePage(signIn.code) : words.finishOnThePage}
              </Text>
            ) : signIn.state === "starting" ? (
              <Text style={styles.signInWaiting}>{words.startingTheSignIn}</Text>
            ) : (
              <Text accessibilityRole="link" onPress={() => void startSignIn()} style={styles.link}>
                {words.signInToGitHubOn(desktopName)}
              </Text>
            )}
            {signInProblem ? <Text style={styles.problem}>{signInProblem}</Text> : null}
          </View>
        ) : null}
      </ScrollView>
      {parent.state === "loading" ? null : (
        <View style={[styles.foot, { paddingBottom: bottomInset + space.md }]}>
          {parentPath ? (
            <Text ellipsizeMode="middle" numberOfLines={1} style={styles.where}>
              {words.clonesInto(parentPath, desktopName)}
            </Text>
          ) : (
            <Text style={styles.problem}>{words.theDesktopDidNotSay}</Text>
          )}
        </View>
      )}
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    input: {
      ...typography.body,
      fontWeight: fontWeight.medium,
      color: colors.textPrimary,
      // Android's own vertical padding would make the card taller than a row.
      paddingVertical: 0,
    },
    fullName: {
      ...typography.meta,
      fontFamily: monoFontFamily,
      color: colors.textMuted,
    },
    problem: {
      ...typography.meta,
      color: colors.toneError,
      paddingHorizontal: space["2xs"],
    },
    progress: {
      gap: space.xs,
    },
    progressName: {
      ...typography.body,
      fontWeight: fontWeight.medium,
      color: colors.textPrimary,
    },
    progressDetail: {
      ...typography.meta,
      color: colors.textMuted,
    },
    track: {
      height: space.xs,
      borderRadius: radius.chip,
      overflow: "hidden",
      backgroundColor: colors.borderSubtle,
    },
    fill: {
      height: "100%",
      borderRadius: radius.chip,
      backgroundColor: colors.toneAccent,
    },
    signIn: {
      gap: space.xs,
      paddingHorizontal: space["2xs"],
      paddingTop: space.sm,
    },
    link: {
      ...typography.body,
      color: colors.accentPrimary,
    },
    signInWaiting: {
      ...typography.body,
      color: colors.textMuted,
    },
    where: {
      ...typography.meta,
      color: colors.textSubtle,
    },
    foot: {
      paddingHorizontal: space.lg,
      paddingTop: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
      backgroundColor: colors.bgApp,
    },
  });
