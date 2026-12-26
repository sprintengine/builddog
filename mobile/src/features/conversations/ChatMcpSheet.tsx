import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { BottomSheet } from "../../components/BottomSheet";
import { PrimaryButton } from "../../components/PrimaryButton";
import { SearchField } from "../../components/SearchField";
import { ChevronIcon, iconSize } from "../../components/glyphs";
import { StateBlock } from "../../components/StateBlock";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { hitTargetMin, radius, space, typography, type Theme } from "../../theme/tokens";
import { monoFontFamily } from "../../theme/fonts";
import { copy } from "../../../../src/shared/copy";
import {
  mcpPillOf,
  mcpPluginSkills,
  mcpServerName,
  mcpServerPlugin,
  mcpServersMatching,
  mcpToolCount,
  mcpToolsKnown,
  type ChatMcpServer,
  type ChatMcpTool,
} from "../../../../packages/conversation-timeline/src/public";
import { SkillChip, type Skill } from "./ChatSkillsSheet";
import { ToolKindGlyph } from "./toolGlyphs";
import { STUDIO_SERVER } from "./chatActivity";
import { mcpBrokenFirst, nextMcpRead, phoneOffersMcpSignIn, type McpRead, type McpSignIn } from "./chatMcpLogic";
import type { WorkspacesApi } from "../../api/tailnetWorkspaces";

// The MCP pill's sheet on the phone: the desktop's MCP card
// (`agentChat/chatMcp.tsx`) as a bottom sheet. Two columns do not fit a phone,
// so the servers are one list, and tapping one opens its tools beneath it:
// each tool's name, read-only and destructive marked, and what it does, with
// the skills its plugin brings. A server waiting on a sign-in or one that
// failed says so in words, and the first is signed in to from here: the page
// opens in the phone's browser, and the address it ends on is pasted back,
// since a sign-in returns to the machine that runs the chat. Retrying is the
// desktop's.

const words = copy.panels.agentChat.chatMcp;

/** The name a server is shown by, as on the desktop: the app's own by the app's name, a plugin's without its plugin. */
const shownName = (id: string) => (id === STUDIO_SERVER ? words.appServer : mcpServerName(id));

/**
 * The chat's MCP servers on the desktop, where the chat runs there (its
 * worktree when it has one), read as the chat opens, again when
 * `refreshKey` moves (a turn started or ended, which is when the CLI reports
 * them), when the app comes back to the front, and on `reread`. A failed read
 * keeps what the last one said; an answer for a chat left behind is dropped.
 */
export function usePhoneMcpServers(
  api: Pick<WorkspacesApi, "readMcpServers"> | null,
  workspaceId: string,
  agentId: string,
  cli: string | null,
  refreshKey: unknown,
): { read: McpRead; reread: () => void } {
  const [read, setRead] = useState<McpRead>({ state: "idle" });
  const asked = useRef(0);
  const reread = useCallback(() => {
    if (!api || !cli || !workspaceId) return;
    const ask = ++asked.current;
    setRead((current) => (current.state === "ready" ? current : { state: "loading" }));
    void api.readMcpServers(workspaceId, cli, agentId).then((answer) => {
      if (ask !== asked.current) return;
      setRead((current) =>
        nextMcpRead(current, answer.ok ? { ok: true, data: answer.data ?? [] } : { ok: false, message: answer.message ?? "" }),
      );
    });
  }, [api, cli, workspaceId, agentId]);
  useEffect(() => {
    setRead({ state: "idle" });
  }, [api, cli, workspaceId, agentId]);
  useEffect(() => {
    reread();
  }, [reread, refreshKey]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") reread();
    });
    return () => subscription.remove();
  }, [reread]);
  return { read, reread };
}

export function ChatMcpSheet({
  visible,
  read,
  reported,
  skills,
  onClose,
  onPickSkill,
  actions,
  signIn,
  onSignedIn,
  onReread,
}: {
  visible: boolean;
  read: McpRead;
  /** The chat's CLI reports how its servers connected and their tools (not an ACP agent). */
  reported: boolean;
  /** The chat's skills, for the ones a server's plugin brings. */
  skills: readonly Skill[];
  onClose: () => void;
  /** Puts a skill in the box, where this phone may. */
  onPickSkill?: (skill: Skill) => void;
  /** What the desktop lets this device do to the chat's servers (its listed `capabilities.mcpServerActions`). */
  actions?: readonly string[];
  /** Absent where this phone may not act on the chat. */
  signIn?: McpSignIn;
  /** A sign-in was finished: the servers are worth reading again. */
  onSignedIn: () => void;
  /** Ask the desktop again, after a read that failed. */
  onReread: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  // Said on the server's own row: a toast would show behind this sheet.
  const [signedInTo, setSignedInTo] = useState<string | null>(null);
  const servers = useMemo(() => (read.state === "ready" ? (mcpPillOf(read.servers)?.servers ?? []) : []), [read]);
  const matches = useMemo(
    () => mcpBrokenFirst(mcpServersMatching(servers, query, (server) => shownName(server.id))),
    [servers, query],
  );
  // The first server opens by itself, as the desktop's card selects it; a search opens every match.
  const opened = (id: string, index: number) => (query.trim() ? true : openId === null ? index === 0 : openId === id);
  const reset = () => {
    setQuery("");
    setOpenId(null);
    setSignedInTo(null);
  };
  const close = () => {
    reset();
    onClose();
  };
  const pickSkill = onPickSkill
    ? (skill: Skill) => {
        reset();
        onPickSkill(skill);
      }
    : undefined;
  const stateInk = (server: ChatMcpServer) =>
    server.status === "needs-auth" ? colors.toneWarn : server.status === "failed" ? colors.toneError : colors.textSubtle;
  return (
    <BottomSheet visible={visible} onClose={close} title={words.mcp}>
      <Text style={styles.meta}>{words.whatTheyAre}</Text>
      {servers.length > 0 ? <SearchField value={query} onChangeText={setQuery} placeholder={words.search} /> : null}
      {read.state === "loading" || read.state === "idle" ? (
        <View style={styles.status}>
          <ActivityIndicator color={colors.textSubtle} />
          <Text style={styles.statusText}>{words.reading}</Text>
        </View>
      ) : null}
      {read.state === "failed" ? (
        <StateBlock action={{ label: words.tryAgain, onPress: onReread }} failed title={words.couldNotRead(read.message)} />
      ) : null}
      {read.state === "ready" && matches.length === 0 ? (
        <Text style={styles.statusText}>{query.trim() ? words.noMatch(query.trim()) : words.none}</Text>
      ) : null}
      {matches.map(({ server, tools }, index) => {
        const open = opened(server.id, index);
        const count = server.status === "connected" ? mcpToolCount(server) : null;
        const stateLine = server.status
          ? `${words.state[server.status]}${count !== null ? ` · ${words.tools(count)}` : ""}`
          : reported
            ? words.notReported
            : null;
        return (
          <View key={server.id} style={styles.server}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={stateLine ? `${shownName(server.id)}, ${stateLine}` : shownName(server.id)}
              onPress={() => setOpenId(open ? "" : server.id)}
              style={({ pressed }) => [styles.serverRow, pressed ? styles.pressed : null]}
            >
              <View style={[styles.mark, server.status === "connected" ? null : styles.dim]}>
                <ToolKindGlyph kind="mcp" color={colors.pillMcp} size={iconSize.sm} />
              </View>
              <View style={styles.rowText}>
                <Text numberOfLines={1} style={styles.name}>
                  {shownName(server.id)}
                </Text>
                {stateLine ? (
                  <Text numberOfLines={1} style={[styles.meta, { color: stateInk(server) }]}>
                    {stateLine}
                  </Text>
                ) : null}
              </View>
              <ChevronIcon direction={open ? "down" : "right"} size={iconSize.sm} tone="textSubtle" />
            </Pressable>
            {/* On the row itself, opened or not: it is what the server is waiting for. */}
            {signIn && phoneOffersMcpSignIn(server, actions) ? (
              <SignInToServer
                serverId={server.id}
                signIn={signIn}
                onSignedIn={() => {
                  setSignedInTo(server.id);
                  onSignedIn();
                }}
              />
            ) : null}
            {signedInTo === server.id ? (
              <Text accessibilityLiveRegion="polite" style={styles.signedIn}>
                {words.signedIn(shownName(server.id))}
              </Text>
            ) : null}
            {open ? (
              <ServerDetail
                server={server}
                tools={tools}
                query={query.trim()}
                reported={reported}
                signsInHere={Boolean(signIn) && phoneOffersMcpSignIn(server, actions)}
                skills={skills}
                onPickSkill={pickSkill}
              />
            ) : null}
          </View>
        );
      })}
    </BottomSheet>
  );
}

/** Sign in to a server, and the box for the address that the phone's browser ends on. */
function SignInToServer({
  serverId,
  signIn,
  onSignedIn,
}: {
  serverId: string;
  signIn: McpSignIn;
  onSignedIn: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const [address, setAddress] = useState("");
  const [asksAddress, setAsksAddress] = useState(false);
  // Its page opened, and the desktop takes no address back for it.
  const [endsElsewhere, setEndsElsewhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    const answer = await signIn(serverId);
    setBusy(false);
    if (!answer.ok) {
      setError(answer.message);
      return;
    }
    setAddress("");
    setAsksAddress(answer.takesAddress);
    setEndsElsewhere(answer.page !== null && !answer.takesAddress);
    if (answer.page) void Linking.openURL(answer.page).catch(() => setError(words.couldNotOpen));
    else onSignedIn();
  };
  const finish = async () => {
    const pasted = address.trim();
    if (!pasted || busy) return;
    setBusy(true);
    setError(null);
    const answer = await signIn(serverId, pasted);
    setBusy(false);
    if (!answer.ok) {
      setError(answer.message);
      return;
    }
    setAsksAddress(false);
    onSignedIn();
  };
  return (
    <View style={styles.signIn}>
      <PrimaryButton
        busy={busy && !asksAddress}
        label={busy && !asksAddress ? words.opening : words.signIn}
        accessibilityLabel={words.signInTo(shownName(serverId))}
        variant="secondary"
        disabled={busy}
        onPress={() => void start()}
      />
      {asksAddress ? (
        <>
          <Text style={styles.meta}>{words.pasteAddress}</Text>
          <TextInput
            accessibilityLabel={words.addressLabel}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            keyboardType="url"
            onChangeText={setAddress}
            onSubmitEditing={() => void finish()}
            returnKeyType="done"
            spellCheck={false}
            style={[styles.address, { color: colors.textPrimary }]}
            value={address}
          />
          <PrimaryButton
            busy={busy}
            label={busy ? words.finishing : words.finish}
            disabled={!address.trim()}
            onPress={() => void finish()} />
        </>
      ) : null}
      {endsElsewhere ? <Text style={styles.meta}>{words.finishOnItsMachine}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.signInError}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function ServerDetail({
  server,
  tools,
  query,
  reported,
  signsInHere,
  skills,
  onPickSkill,
}: {
  server: ChatMcpServer;
  tools: readonly ChatMcpTool[];
  query: string;
  reported: boolean;
  /** Its row has a Sign in of its own; else the words say where to do it. */
  signsInHere: boolean;
  skills: readonly Skill[];
  onPickSkill?: (skill: Skill) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const plugin = mcpServerPlugin(server);
  const pluginSkills = mcpPluginSkills(server, skills);
  if (server.status !== "connected") {
    // Its state is said on its row already; a line adds only why it failed, or that nothing is known.
    const said =
      server.status === "failed"
        ? (server.error ?? null)
        : server.status === "needs-auth" && !signsInHere
          ? words.signInOnItsMachine
        : !server.status && !reported
          ? words.toolsNotListed
          : null;
    return said ? (
      <View style={styles.detail}>
        <Text style={styles.said}>{said}</Text>
      </View>
    ) : null;
  }
  const known = mcpToolsKnown(server);
  return (
    <View style={styles.detail}>
      {plugin ? <Text style={styles.meta}>{words.fromPlugin(plugin)}</Text> : null}
      {server.error ? <Text style={styles.said}>{server.error}</Text> : null}
      {pluginSkills.length > 0 ? (
        <View style={styles.section}>
          <View style={styles.chips}>
            {pluginSkills.map((skill) => (
              <SkillChip key={skill.name} skill={skill} onPress={onPickSkill ? () => onPickSkill(skill) : undefined} />
            ))}
          </View>
        </View>
      ) : null}
      {known.kind === "unlisted" ? (
        <Text style={styles.said}>{reported ? words.noTools : words.toolsNotListed}</Text>
      ) : null}
      {known.kind === "listed" && known.tools.length === 0 ? <Text style={styles.said}>{words.noTools}</Text> : null}
      {known.kind === "listed" && known.tools.length > 0 ? (
        <View style={styles.section}>
          {tools.map((tool) => (
            <View key={tool.name} style={styles.tool}>
              <View style={styles.toolHead}>
                <Text numberOfLines={1} style={styles.toolName}>
                  {tool.name}
                </Text>
                {tool.readOnly ? <Text style={styles.tag}>{words.readOnly}</Text> : null}
                {tool.destructive ? (
                  <Text style={[styles.tag, { color: colors.toneError, borderColor: colors.toneError }]}>
                    {words.destructive}
                  </Text>
                ) : null}
              </View>
              {tool.description ? <Text style={styles.meta}>{tool.description}</Text> : null}
            </View>
          ))}
          {known.more > 0 && !query ? <Text style={styles.said}>{words.moreTools(known.more)}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    server: { paddingTop: space.xs },
    serverRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
    mark: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
    dim: { opacity: 0.5 },
    pressed: { opacity: 0.7 },
    rowText: { flex: 1, minWidth: 0 },
    name: { ...typography.body, color: colors.textPrimary },
    meta: { ...typography.meta, color: colors.textSubtle },
    detail: { paddingLeft: 28 + space.md, gap: space.xs, paddingBottom: space.sm },
    signIn: { paddingLeft: 28 + space.md, gap: space.sm, paddingBottom: space.sm },
    signedIn: { ...typography.meta, color: colors.toneGood, paddingLeft: 28 + space.md, paddingBottom: space.sm },
    signInError: { ...typography.meta, color: colors.toneError },
    address: {
      ...typography.body,
      minHeight: hitTargetMin,
      paddingHorizontal: space.md,
      borderRadius: radius.control,
      borderWidth: 1,
      borderColor: colors.borderDefault,
    },
    said: { ...typography.meta, color: colors.textMuted },
    section: { paddingTop: space.xs, gap: space["2xs"] },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
    tool: { paddingVertical: space["2xs"] },
    toolHead: { flexDirection: "row", alignItems: "center", gap: space.xs },
    toolName: { ...typography.meta, fontFamily: monoFontFamily, color: colors.textPrimary, flexShrink: 1 },
    tag: {
      ...typography.meta,
      color: colors.textSubtle,
      borderColor: colors.borderDefault,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderRadius: radius.chip,
      paddingHorizontal: space["2xs"],
    },
    status: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.md },
    statusText: { ...typography.meta, color: colors.textMuted, paddingVertical: space.md },
  });
}
