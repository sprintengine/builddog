import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, StyleSheet, Text, TextInput, View } from "react-native";

import { KnowledgeGlyph, iconSize } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { WorkingMark } from "../../components/WorkingMark";
import { useInSheet } from "../../components/BottomSheet";
import { SheetOption } from "../../components/SheetOption";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { radius, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import type { WorkspacesApi } from "../../api/tailnetWorkspaces";
import type { KnowledgeBaseChoice, KnowledgeBaseRepository } from "../../../../packages/studio-protocol/src/public";
import {
  knowledgeLocation,
  knowledgeRows,
  typedKnowledgeChoice,
  type KnowledgeBasePage,
  type KnowledgeBaseState,
} from "./knowledgeBaseLogic";
import { copy } from "../../../../src/shared/copy";

// The knowledge base in the phone's "+": a row on its first page, and
// the pages that row leads to (knowledgeBaseLogic.ts), drawn inside the same
// pop-out so it pages as the desktop's "+" menu slides. What is set is the
// project's knowledge base on the desktop, the setting its Settings ▸
// Knowledge lists, so a chat started there in the project is told where it is.

const words = copy.phone.knowledgeBase;

/** A project's knowledge base on the desktop, as the sheet reads and sets it. */
export type PhoneKnowledgeBase = {
  state: KnowledgeBaseState | null;
  refusal: string | null;
  repositories: { list: KnowledgeBaseRepository[] | null; note: string | null };
  load: () => void;
  loadRepositories: () => void;
  set: (choice: KnowledgeBaseChoice | null) => Promise<{ ok: true } | { ok: false; message: string }>;
};

/**
 * Read when `load` is first called (the sheet's row is opened), for the
 * project `folder` belongs to there; or at once when `eager` (a chat's
 * Knowledge pill says where it is), and again as the app comes back to the
 * front, for a change made on the desktop meanwhile.
 */
export function usePhoneKnowledgeBase(
  api: WorkspacesApi | null,
  /** The desktop `api` reaches: the place is it and `folder`, not the api object, which is rebuilt as sessions change. */
  deviceId: string | null,
  folder: string | null,
  options: { eager?: boolean } = {},
): PhoneKnowledgeBase | null {
  const eager = options.eager === true;
  const [state, setState] = useState<KnowledgeBaseState | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [repositories, setRepositories] = useState<PhoneKnowledgeBase["repositories"]>({ list: null, note: null });
  // Read through a ref: a new api object for the same desktop keeps what was read.
  const apiRef = useRef(api);
  apiRef.current = api;
  const reachable = api !== null && deviceId !== null;
  const asking = useRef(0);
  // Which place the hook is on: a write or a list answered after it moved is not this place's.
  const place = useRef(0);
  useEffect(() => {
    asking.current += 1;
    place.current += 1;
    setState(null);
    setRefusal(null);
    setRepositories({ list: null, note: null });
  }, [deviceId, folder]);
  const load = useCallback(() => {
    const current = apiRef.current;
    if (!reachable || !current || !folder) return;
    const ask = ++asking.current;
    void current.readKnowledgeBase(folder).then((read) => {
      if (ask !== asking.current) return;
      // A read that is refused keeps what was read before, so the pill stays.
      if (read.ok && read.data) {
        setState(read.data);
        setRefusal(null);
      } else setRefusal(read.message ?? words.desktopNeedsUpdate);
    });
  }, [reachable, deviceId, folder]);
  useEffect(() => {
    if (!eager) return;
    load();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") load();
    });
    return () => subscription.remove();
  }, [eager, load]);
  const loadRepositories = useCallback(() => {
    const current = apiRef.current;
    if (!reachable || !current) return;
    const at = place.current;
    void current.listKnowledgeRepositories().then((read) => {
      if (at !== place.current) return;
      setRepositories(
        read.ok && read.data
          ? { list: read.data.repositories, note: read.data.note ?? null }
          : { list: [], note: read.message ?? words.desktopNeedsUpdate },
      );
    });
  }, [reachable, deviceId]);
  const set = useCallback(
    async (choice: KnowledgeBaseChoice | null) => {
      const current = apiRef.current;
      if (!reachable || !current || !folder) return { ok: false as const, message: words.desktopNeedsUpdate };
      const at = place.current;
      const written = await current.setKnowledgeBase(folder, choice);
      const view = written.data;
      if (!written.ok || !view) return { ok: false as const, message: written.message ?? words.desktopNeedsUpdate };
      if (at !== place.current) return { ok: true as const };
      setState((before) => ({ ...view, choices: before?.choices ?? { folders: [], mcpServers: [] } }));
      load();
      return { ok: true as const };
    },
    [reachable, deviceId, folder, load],
  );
  return useMemo(
    () => (reachable && folder ? { state, refusal, repositories, load, loadRepositories, set } : null),
    [reachable, folder, state, refusal, repositories, load, loadRepositories, set],
  );
}

/** The "+"'s row: Knowledge base, with where it is underneath. */
export function KnowledgeBaseOption({ model, onOpen }: { model: PhoneKnowledgeBase; onOpen: () => void }) {
  const location = knowledgeLocation(model.state);
  return (
    <SheetOption
      icon={<KnowledgeGlyph size={iconSize.sm} tone="textMuted" />}
      label={words.knowledgeBase}
      onPress={onOpen}
      opens
      sub={location ?? undefined}
    />
  );
}

/**
 * One page of the knowledge base, inside the "+": its rows, and the field a folder or a repository is typed into. A pick sets it
 * and calls `onDone`; a refusal is said on the page.
 */
export function KnowledgeBasePageView({
  model,
  page,
  onPage,
  onDone,
}: {
  model: PhoneKnowledgeBase;
  page: KnowledgeBasePage;
  onPage: (page: KnowledgeBasePage) => void;
  onDone: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  // On a sheet its words stand under the title; in the "+" they keep the rows' own margin.
  const flush = useInSheet() ? styles.flush : null;
  const [saving, setSaving] = useState(false);
  const { loadRepositories } = model;
  useEffect(() => {
    setQuery("");
    setFailed(null);
    if (page === "repository") loadRepositories();
  }, [page, loadRepositories]);
  const pick = (choice: KnowledgeBaseChoice | null) => {
    if (saving) return;
    setSaving(true);
    setFailed(null);
    void model.set(choice).then((result) => {
      setSaving(false);
      if (result.ok) onDone();
      else setFailed(words.couldNotSet(result.message));
    });
  };
  const rows = knowledgeRows({
    page,
    state: model.state,
    refusal: model.refusal,
    repositories: model.repositories,
    query,
  });
  return (
    <View>
      {page === "kinds" ? <Text style={[styles.note, flush]}>{words.whatItIs}</Text> : null}
      {saving ? (
        <View accessibilityLiveRegion="polite" style={[styles.saving, flush]}>
          <WorkingMark size={12} />
          <Text style={styles.savingText}>{words.saving}</Text>
        </View>
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" style={[styles.note, flush, styles.failed]}>
          {failed}
        </Text>
      ) : null}
      {rows.map((row) =>
        row.kind === "page" ? (
          <SheetOption
            disabled={row.disabled}
            key={row.key}
            label={row.label}
            onPress={() => onPage(row.to)}
            opens
            current={row.sub !== undefined}
            sub={row.sub ?? (row.to === "kinds" ? undefined : words.kindsWhat[row.to])}
          />
        ) : row.kind === "pick" ? (
          <SheetOption disabled={saving} key={row.key} label={row.label} onPress={() => pick(row.choice)} selected={row.selected} />
        ) : row.kind === "field" ? (
          <View key={row.key} style={[styles.field, flush ? styles.fieldFlush : null]}>
            <TextInput
              accessibilityLabel={row.label}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setQuery}
              onSubmitEditing={() => {
                const choice = typedKnowledgeChoice(row.for, query);
                if (choice) pick(choice);
              }}
              placeholder={row.label}
              placeholderTextColor={colors.textSubtle}
              returnKeyType="done"
              style={styles.input}
              value={query}
            />
          </View>
        ) : row.kind === "label" ? (
          <Text accessibilityRole="header" key={row.key} style={[styles.label, flush]}>
            {row.label}
          </Text>
        ) : (
          <Text key={row.key} style={[styles.note, flush]}>
            {row.label}
          </Text>
        ),
      )}
      {page === "kinds" && model.refusal ? <PrimaryButton label={words.tryAgain} onPress={model.load} variant="secondary" /> : null}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    field: {
      marginHorizontal: space.xs,
      marginVertical: space.xs,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      ...raisedControl(theme),
      borderRadius: radius.control,
    },
    input: {
      ...typography.body,
      color: colors.textPrimary,
      padding: 0,
    },
    label: {
      ...typography.micro,
      color: colors.textMuted,
      paddingHorizontal: space.lg,
      paddingTop: space.sm,
      paddingBottom: space["2xs"],
    },
    saving: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
    savingText: { ...typography.meta, color: colors.textMuted },
    failed: { color: colors.toneError },
    flush: { paddingHorizontal: 0 },
    fieldFlush: { marginHorizontal: 0 },
    note: {
      ...typography.meta,
      color: colors.textSubtle,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
  });
};
