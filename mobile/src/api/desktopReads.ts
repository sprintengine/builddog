import type { StudioClient } from "../../../packages/client-runtime/src/public";
import {
  studioGrantAllows,
  type AgentSetupMode,
  type HomeMachineCandidate,
  type HomeMachineState,
  type StudioBrowserTab,
  type StudioPullRequestDetail,
  type StudioPullRequestDiffPage,
  type StudioShare,
} from "../../../packages/studio-protocol/src/public";
import { desktopStudio, studioFailure, type DesktopStudioOptions, type DesktopTarget } from "./desktopStudio";
import type { ApiResult } from "./types";
import { copy } from "../../../src/shared/copy";

// What the phone reads of a paired desktop beside its chats, on the desktop's
// Studio protocol (desktopStudio.ts): the pages it shares on the tailnet, the
// tabs open in its browser, a pull request read in full, and how it stands
// with the home machine, whose settings the person's other desktops copy.
//
// What the phone may do is the desktop's answer, never a guess: a control is
// drawn only where the desktop serves the method and this pairing's grant, as
// the desktop reads it now, allows it.

const READ_TIMEOUT_MS = 15_000;
/** A pull request's checks and files come from GitHub, through the desktop. */
const PULL_REQUEST_TIMEOUT_MS = 30_000;

/** Everything the Web and fleet screens draw from one desktop. */
export interface DesktopSnapshot {
  webTargets: StudioShare[];
  /** The desktop reads a pull request in full for this pairing. */
  canReadPullRequests: boolean;
}

/** One ask of the desktop's Studio, answered or failed in the phone's words within `timeoutMs`. */
async function ask<T>(
  target: DesktopTarget,
  work: (client: StudioClient) => Promise<T>,
  options: DesktopStudioOptions & { timeoutMs?: number } = {},
): Promise<ApiResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const data = await Promise.race([
      desktopStudio(target, options).then(work),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(copy.phone.api.desktopReads.theDesktopDidNotAnswer)), options.timeoutMs ?? READ_TIMEOUT_MS);
      }),
    ]);
    return { ok: true, data };
  } catch (error) {
    const failed = studioFailure(error);
    return { ok: false, errorCode: failed.errorCode, message: failed.message };
  } finally {
    clearTimeout(timer);
  }
}

/** Whether this connection may call a method: the desktop serves its family, and the grant allows it. */
function may(client: StudioClient, capability: Parameters<StudioClient["supports"]>[0], method: Parameters<typeof studioGrantAllows>[1]): boolean {
  return client.supports(capability) && studioGrantAllows(client.welcome.grant, method);
}

/**
 * The desktop's shares, read only where this pairing may. A pairing that may
 * not read them is answered with an empty snapshot, not a failure: there is
 * nothing for it to see.
 */
export function readDesktopSnapshot(target: DesktopTarget, options: DesktopStudioOptions = {}): Promise<ApiResult<DesktopSnapshot>> {
  return ask(
    target,
    async (client) => {
      const shares = may(client, "shares", "shares.list") ? await client.rpc["shares.list"]({}) : { shares: [] };
      return {
        webTargets: shares.shares,
        canReadPullRequests: may(client, "pull-request-reads", "pullRequests.detail"),
      };
    },
    options,
  );
}

/** One pull request in full, by its GitHub URL. */
export function readPullRequestDetail(
  target: DesktopTarget,
  url: string,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<StudioPullRequestDetail>> {
  return ask(target, (client) => client.rpc["pullRequests.detail"]({ url }), { ...options, timeoutMs: PULL_REQUEST_TIMEOUT_MS });
}

/** A page of one changed file's diff, from line `offset`. */
export function readPullRequestDiff(
  target: DesktopTarget,
  input: { url: string; path: string; offset?: number },
  options: DesktopStudioOptions = {},
): Promise<ApiResult<StudioPullRequestDiffPage>> {
  return ask(target, (client) => client.rpc["pullRequests.diff"](input), { ...options, timeoutMs: PULL_REQUEST_TIMEOUT_MS });
}

/**
 * The pages open in the desktop's built-in browser, where it serves them and
 * this pairing may read the desktop; null where it does not, so the phone
 * draws nothing rather than an empty list. `canClose` says whether this
 * pairing may close one.
 */
export function readDesktopBrowserTabs(
  target: DesktopTarget,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<{ tabs: StudioBrowserTab[]; canClose: boolean } | null>> {
  return ask(
    target,
    async (client) => {
      if (!may(client, "browser-tabs", "browserTabs.list")) return null;
      const { tabs } = await client.rpc["browserTabs.list"]({});
      return { tabs, canClose: may(client, "browser-tabs", "browserTabs.close") };
    },
    options,
  );
}

/** Close one of the desktop's browser tabs, as its pane's close button would. */
export function closeDesktopBrowserTab(
  target: DesktopTarget,
  tabId: string,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<{ closed: boolean }>> {
  const commandId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return ask(target, (client) => client.rpc["browserTabs.close"]({ tabId, commandId }), options);
}

/**
 * Which setup the desktop's agents read, and whether this pairing may choose
 * it there. A desktop that does not serve the choice is answered as using
 * BuildDog's own setup, which is all that it can use, with nothing to choose. Null where
 * this pairing may not read the desktop, so the phone draws nothing.
 */
export function readDesktopAgentSetup(
  target: DesktopTarget,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<{ setup: AgentSetupMode; canChoose: boolean } | null>> {
  return ask(
    target,
    async (client) => {
      if (!client.supports("agent-sync-setup")) return { setup: "builddog", canChoose: false };
      if (!studioGrantAllows(client.welcome.grant, "agentSync.setup")) return null;
      const { setup } = await client.rpc["agentSync.setup"]({});
      return { setup, canChoose: studioGrantAllows(client.welcome.grant, "agentSync.setSetup") };
    },
    options,
  );
}

/**
 * Give the desktop a name, which it keeps the same on the owner's other
 * desktops. Its kind and colour are kept as they are. Answers false where the
 * desktop does not share names or this pairing may not change them.
 */
export function renameDesktop(
  target: DesktopTarget,
  name: string,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<boolean>> {
  return ask(
    target,
    async (client) => {
      if (!may(client, "machine-marks-sync", "launchSettings.update") || !studioGrantAllows(client.welcome.grant, "launchSettings.get")) return false;
      const { settings } = await client.rpc["launchSettings.get"]({});
      const commandId = `rename-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const mark = { ...settings.machineMarks.local, name };
      await client.rpc["launchSettings.update"]({ commandId, patch: { machineMarks: { local: mark } } });
      return true;
    },
    options,
  );
}

/** Choose the setup that the desktop's agents read from now on. */
export function chooseDesktopAgentSetup(
  target: DesktopTarget,
  setup: AgentSetupMode,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<{ setup: AgentSetupMode }>> {
  const commandId = `setup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return ask(target, (client) => client.rpc["agentSync.setSetup"]({ setup, commandId }), options);
}

/** What a desktop says of the home machine, or that its BuildDog is too old to say. */
export type DesktopHomeMachineAnswer =
  | { needsUpdate: true }
  /** `canChange` says whether this pairing may choose the home machine and keep the desktop's own settings. */
  | { needsUpdate?: undefined; state: HomeMachineState; canChange: boolean };

/**
 * Which machine is home, as the desktop knows it, and how the desktop stands
 * with it. Null where this pairing is not the owner's own, so the phone draws
 * nothing.
 */
export function readDesktopHomeMachine(
  target: DesktopTarget,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<DesktopHomeMachineAnswer | null>> {
  return ask(
    target,
    async (client) => {
      const { grant } = client.welcome;
      if (!studioGrantAllows(grant, "homeMachine.state")) return null;
      if (!client.supports("home-machine")) return { needsUpdate: true as const };
      const state = await client.rpc["homeMachine.state"]({});
      const canChange =
        studioGrantAllows(grant, "homeMachine.choose") && studioGrantAllows(grant, "homeMachine.setTakesPart");
      return { state, canChange };
    },
    options,
  );
}

/** Choose the home machine from the ones that the desktop offers. */
export function chooseHomeMachine(
  target: DesktopTarget,
  environmentId: HomeMachineCandidate["environmentId"],
  options: DesktopStudioOptions = {},
): Promise<ApiResult<HomeMachineState>> {
  const commandId = `home-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return ask(target, (client) => client.rpc["homeMachine.choose"]({ commandId, environmentId }), options);
}

/** Whether the desktop shares settings with the home machine, or keeps its own. */
export function setDesktopTakesPart(
  target: DesktopTarget,
  takesPart: boolean,
  options: DesktopStudioOptions = {},
): Promise<ApiResult<HomeMachineState>> {
  const commandId = `takes-part-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return ask(target, (client) => client.rpc["homeMachine.setTakesPart"]({ commandId, takesPart }), options);
}
