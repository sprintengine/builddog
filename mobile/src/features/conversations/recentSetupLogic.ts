// The setups that New's model picker leads with: a CLI, its model, the effort,
// the speed and the access, together, as this phone last started chats with them. Pure,
// so that the regression suite reads the rules that the picker draws by.

import { chatCliMark, type ChatListRow } from "./conversationListLogic";
import { DEFAULT_MODEL_ID } from "./conversationLogic";
import { PERMISSION_PRESET_OPTIONS, type PermissionPreset } from "./launchLogic";
import {
  effortLabel,
  familyForModel,
  hasFastMode,
  keptEffort,
  modelLevels,
  pickedWindowLabel,
  pickerLabel,
  type PickerProvider,
} from "./modelPickerLogic";
import { copy } from "../../../../src/shared/copy";

/**
 * What a chat is started with. A null model or effort is the CLI's own
 * default, and a null access is the desktop's default.
 */
export type ChatSetup = {
  cli: string;
  model: string | null;
  effort: string | null;
  /** The model's faster speed, which can cost more. */
  fast: boolean;
  access: PermissionPreset | null;
};

/** One recent setup as the picker draws it. */
export type RecentSetup = { key: string; setup: ChatSetup; name: string; detail: string };

/** How many setups are drawn. */
const SHOWN = 3;
/** How many are kept: more than are drawn, because a desktop may not offer some of them. */
const KEPT = 12;

const words = copy.phone.conversations.recentSetups;

const setupKey = (setup: ChatSetup) => JSON.stringify([setup.cli, setup.model, setup.effort, setup.fast, setup.access]);

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/**
 * The setups as stored, newest first. One whose access this build does not
 * know is dropped whole, so that it is never applied with another access.
 */
export function normalizeRecentSetups(raw: unknown): ChatSetup[] {
  if (!Array.isArray(raw)) return [];
  const setups: ChatSetup[] = [];
  for (const entry of raw as unknown[]) {
    if (!entry || typeof entry !== "object") continue;
    const { cli, model, effort, fast, access } = entry as Record<string, unknown>;
    const preset = PERMISSION_PRESET_OPTIONS.find((option) => option.id === access)?.id ?? null;
    if (!text(cli) || (preset === null && access !== null)) continue;
    setups.push({ cli: cli as string, model: text(model), effort: text(effort), fast: fast === true, access: preset });
  }
  return setups.slice(0, KEPT);
}

/** The setups with this one at the front, and once only. */
export function recordRecentSetup(setups: readonly ChatSetup[], started: ChatSetup): ChatSetup[] {
  const key = setupKey(started);
  return [started, ...setups.filter((setup) => setupKey(setup) !== key)].slice(0, KEPT);
}

/**
 * What the listed chats say of the setups in use, the chat that moved last
 * first. Only the CLI and the model are read from a chat: the effort, the speed
 * and the access are left at their defaults.
 */
export function setupsOfChats(
  chats: readonly { thread: Pick<ChatListRow["thread"], "providerId" | "modelId" | "models" | "updatedAt"> }[],
): ChatSetup[] {
  const setups = new Map<string, ChatSetup>();
  for (const { thread } of [...chats].sort((a, b) => b.thread.updatedAt - a.thread.updatedAt)) {
    const mark = chatCliMark(thread);
    if (mark.kind === "chat") continue;
    const model = thread.modelId && thread.modelId !== DEFAULT_MODEL_ID ? thread.modelId : null;
    const setup: ChatSetup = { cli: mark.cli, model, effort: null, fast: false, access: null };
    if (!setups.has(setupKey(setup))) setups.set(setupKey(setup), setup);
  }
  return [...setups.values()];
}

/**
 * The rows that lead the picker: the setups that this phone started, and then
 * those of the listed chats where a row is still free and the model has none.
 * A setup is left out when the desktop does not offer its CLI, its model or
 * its access. The effort is said, and applied, as the model can run it now. Fast
 * is said where it is on, and is dropped where the model has none or New cannot
 * send it (`fastOffered`). The access is always said.
 */
export function recentSetups(input: {
  started: readonly ChatSetup[];
  listed: readonly ChatSetup[];
  providers: readonly PickerProvider[];
  accessOffered: (cli: string) => readonly { id: PermissionPreset; label: string }[];
  fastOffered: boolean;
}): RecentSetup[] {
  const { started, listed, providers, accessOffered, fastOffered } = input;
  const unstarted = listed.filter((setup) => !started.some((own) => own.cli === setup.cli && own.model === setup.model));
  const rows: RecentSetup[] = [];
  for (const kept of [...started, ...unstarted]) {
    if (rows.length === SHOWN) break;
    const provider = providers.find((entry) => entry.cli === kept.cli);
    if (!provider) continue;
    const families = provider.rows.flatMap((row) => (row.family ? [row.family] : []));
    const family = familyForModel(families, kept.model);
    if (kept.model !== null && !family) continue;
    const access = accessOffered(kept.cli).find((option) => option.id === kept.access);
    if (kept.access !== null && !access) continue;
    const levels = modelLevels(provider, kept.model);
    const setup = {
      ...kept,
      effort: keptEffort(levels, kept.effort),
      fast: kept.fast && fastOffered && hasFastMode(provider, kept.model),
    };
    const key = setupKey(setup);
    if (rows.some((row) => row.key === key)) continue;
    // The window is said only where it is not the model's usual one.
    const window = family && family.variants[0].id !== kept.model ? pickedWindowLabel(providers, kept) : null;
    // "Auto" is also a level of reasoning, so as an access it says which it is.
    const accessWords = access ? (access.id === "auto" ? words.autoAccess : access.label) : words.defaultAccess;
    rows.push({
      key,
      setup,
      name: pickerLabel(providers, setup, setup.cli),
      detail: [
        window,
        levels.length ? effortLabel(levels, setup.effort) : null,
        setup.fast ? copy.ui.cliModelPicker.fast : null,
        accessWords,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  return rows;
}

/** Whether this is what New is set to. */
export function sameSetup(a: ChatSetup, b: Omit<ChatSetup, "cli"> & { cli: string | null }): boolean {
  return a.cli === b.cli && a.model === b.model && a.effort === b.effort && a.fast === b.fast && a.access === b.access;
}

/** The CLIs with those used last first. One that was never used keeps its place after them. */
export function providersByUse(
  providers: readonly PickerProvider[],
  setups: readonly ChatSetup[],
): PickerProvider[] {
  const used = [...new Set(setups.map((setup) => setup.cli))];
  const rank = (provider: PickerProvider) => {
    const at = used.indexOf(provider.cli);
    return at < 0 ? used.length : at;
  };
  return [...providers].sort((a, b) => rank(a) - rank(b));
}
