import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import {
  negotiateChatCapabilities,
  studioOffers,
  type ChatCapabilities,
} from "../../../packages/client-runtime/src/public";
import {
  CONVERSATION_FORK_CAPABILITY,
  CONVERSATION_HANDOFF_CAPABILITY,
  CONVERSATION_MESSAGE_IMAGES_CAPABILITY,
  CONVERSATION_REWIND_CAPABILITY,
  CONVERSATION_PLANS_CAPABILITY,
  CONVERSATION_STOP_SUBAGENT_CAPABILITY,
  CONVERSATION_SUBAGENTS_CAPABILITY,
} from "../../../packages/conversation-protocol/src/public";
import {
  STUDIO_AGENT_SECRETS_CAPABILITY,
  STUDIO_CHAT_CONTAINERS_CAPABILITY,
  STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY,
  studioGrantAllowsTopic,
  type StudioWelcomeFrame,
} from "../../../packages/studio-protocol/src/public";
import { copy } from "../../../src/shared/copy";
import { policyAllows } from "../../../src/shared/policy/policy-limits";
import { validateManagedPolicy } from "../../../src/shared/policy/policy-validate";
import { desktopStudio, desktopWelcome, onDesktopWelcome, studioTargetOf, type DesktopTarget } from "./desktopStudio";

// What the phone offers in a desktop's chats, read from what that desktop's
// Studio said in its welcome: its capabilities, its chats' and this pairing's
// grant, read by the method table (`studioGrantAllows`). Every client asks
// the runtime's one function for the chat flags (`negotiateChatCapabilities`);
// the few the phone draws beyond them are read here from the same welcome.
// Nothing is read from what the desktop said at pairing time, and nothing is
// offered before the desktop has said anything.

/** What a desktop's chats may show on this phone. */
export type PhoneChatOffers = ChatCapabilities & {
  /** The desktop's Studio has said what it serves, in this run of the app. */
  said: boolean;
  /** The desktop serves its chats and this pairing may follow them. */
  follow: boolean;
  /** The picture a step made or looked at is read from the desktop. */
  stepPictures: boolean;
  /** The pictures the person sent are read back from the desktop. */
  sentPictures: boolean;
  /** A plan the agent proposes is drawn as one, to approve or send back. */
  plans: boolean;
  /** One of the chat's agents is stopped by itself. */
  stopAgents: boolean;
  /** The desktop names the chat's sub-agents (the chats this one started). */
  subagents: boolean;
  /** The files a chat's agent showed are read from the desktop (`fileViews.read`), drawn as a card of each. */
  fileViews: boolean;
  /** The desktop keeps what a chat's agent asks the person for (`secret.ask`), drawn as a card of each. */
  secretAsks: boolean;
  /** This pairing may answer one. */
  answerSecrets: boolean;
  /** What a chat's agent made and named (`artifact.save`) is followed and read from the desktop, drawn as a card of each. */
  artifacts: boolean;
  /** A file that a reply links to, and a picture that it names, are read by path (`files.readText`, `files.readImage`). */
  linkedFiles: boolean;
  /** Settle, Mark unread, Snooze and visit stamps: the Studio keeps its chats' rest (`chat-lifecycle`) and the grant reaches it. */
  manage: boolean;
  /** What was said in its chats is searched there (`conversation.searchChats`). */
  searchChats: boolean;
  /** A chat is handed off to a fresh session there (`conversation.handoff`): the "+"'s Hand off. */
  handoff: boolean;
  /** A chat is taken back to before one of its messages there (`conversation.rewind`): Rewind to…. */
  rewind: boolean;
  /** A chat is forked beside it there (`conversation.fork`): Fork from…. */
  fork: boolean;
  /** Move to folder: the Studio moves its chats to another of its projects (`chat-move`) and the grant reaches it. */
  move: boolean;
  /** Continue on another machine: the Studio hands its chats over and takes others' (`chat-transfer`), to the owner's own phone. */
  transfer: boolean;
  /**
   * New chat may ask for a fresh container on the desktop (`chat-containers`):
   * the desktop offers it only while its containers are on, and the grant may start chats.
   */
  chatContainers: boolean;
  /**
   * A schedule made here keeps the pictures and files attached to it
   * (`schedule-attachments`): they are sent up first, and the desktop keeps
   * them with the schedule and sends them with each run.
   */
  scheduleAttachments: boolean;
  /** New chat may start under no project, in a folder of its own on the desktop (`conversation.create`'s `noProject`). */
  noProjectChats: boolean;
  /**
   * New chat may walk the desktop's folders and start in any of them
   * (`files.listFolders` and `conversation.create`'s `folder`). Only for a
   * pairing that holds the owner's grant there: any other is held to the
   * folders the desktop already knows, which its projects already are.
   */
  folderChats: boolean;
  /** New chat may make a new project on the desktop, a folder with a repository in it, and start there (`github.newProject`). */
  newProjects: boolean;
  /**
   * New chat may clone a repository onto the desktop and start there
   * (`github.clone`): Import from Git. Held to the owner's grant, as a new
   * project is.
   */
  gitClones: boolean;
  /**
   * Import from Git lists the repositories that the desktop's `gh` reaches
   * (`versionControl.probeProviders` and `versionControl.listRepositories`).
   * Without it a pasted URL still clones.
   */
  repositoryLists: boolean;
  /** Import from Git may sign the desktop's `gh` in, through this phone's browser (`providers.signIn*`). */
  githubSignIn: boolean;
  /** The server keeps the person's projects and this pairing may read them (`projects.list`). */
  projects: boolean;
  /** It may make, change and delete them too, and start a project's chat. */
  makeProjects: boolean;
  /**
   * Why no agent may start work at a set time there, in words, or null when it
   * may: the managed policy of that machine (docs/managed-policy.md,
   * `limits.schedules`). What is saved there stays listed. The machine refuses
   * what would make or run one as well, so this only leaves the choices out.
   */
  schedulesOff: string | null;
};

function schedulesOffOf(policy: StudioWelcomeFrame["policy"]): string | null {
  if (!policy) return null;
  const read = validateManagedPolicy(policy.document);
  return read.ok && !policyAllows(read.policy, "schedules") ? copy.server.policy.schedulesOff(policy.organization) : null;
}

/** The phone's chat flags from a desktop's welcome; everything off before there is one. */
export function phoneChatOffers(welcome: Pick<StudioWelcomeFrame, "capabilities" | "conversation" | "grant" | "policy"> | null): PhoneChatOffers {
  const chat = negotiateChatCapabilities(welcome ? { via: "studio", welcome } : null);
  const serves = (name: string) => welcome?.conversation.capabilities.includes(name) === true;
  const follow = !!welcome && studioGrantAllowsTopic(welcome.grant, "conversation.session");
  const gitClones =
    !!welcome &&
    welcome.grant.owner &&
    studioOffers(welcome, "conversation.create") &&
    studioOffers(welcome, "files.listFolders") &&
    studioOffers(welcome, "github.clone");
  const repositoryLists =
    gitClones &&
    studioOffers(welcome!, "versionControl.probeProviders") &&
    studioOffers(welcome!, "versionControl.listRepositories");
  return {
    ...chat,
    said: !!welcome,
    follow,
    stepPictures: follow && serves("conversation-images") && studioOffers(welcome!, "conversation.picture"),
    sentPictures:
      follow && serves(CONVERSATION_MESSAGE_IMAGES_CAPABILITY) && studioOffers(welcome!, "conversation.picture"),
    plans: serves(CONVERSATION_PLANS_CAPABILITY),
    stopAgents: !!welcome && serves(CONVERSATION_STOP_SUBAGENT_CAPABILITY) && studioOffers(welcome, "conversation.stopSubagent"),
    subagents: follow && serves(CONVERSATION_SUBAGENTS_CAPABILITY),
    fileViews: follow && studioOffers(welcome!, "fileViews.read"),
    secretAsks: !!welcome && welcome.capabilities.includes(STUDIO_AGENT_SECRETS_CAPABILITY) && studioGrantAllowsTopic(welcome.grant, "agentSecrets.asks"),
    answerSecrets: !!welcome && studioOffers(welcome, "agentSecrets.save"),
    artifacts: !!welcome && studioOffers(welcome, "artifacts.read") && studioGrantAllowsTopic(welcome.grant, "artifacts.list"),
    linkedFiles:
      follow &&
      studioOffers(welcome!, "files.stat") &&
      studioOffers(welcome!, "files.readText") &&
      studioOffers(welcome!, "files.readImage"),
    manage: !!welcome && studioOffers(welcome, "conversation.markUnread"),
    searchChats: !!welcome && studioOffers(welcome, "conversation.searchChats"),
    handoff: chat.operate && serves(CONVERSATION_HANDOFF_CAPABILITY) && studioOffers(welcome!, "conversation.handoff"),
    rewind: chat.operate && serves(CONVERSATION_REWIND_CAPABILITY) && studioOffers(welcome!, "conversation.rewind"),
    fork: chat.operate && serves(CONVERSATION_FORK_CAPABILITY) && studioOffers(welcome!, "conversation.fork"),
    move: !!welcome && studioOffers(welcome, "conversation.move"),
    transfer:
      !!welcome &&
      welcome.grant.owner &&
      studioOffers(welcome, "chatTransfer.begin") &&
      studioOffers(welcome, "chatTransfer.arrive"),
    chatContainers:
      !!welcome &&
      welcome.capabilities.includes(STUDIO_CHAT_CONTAINERS_CAPABILITY) &&
      studioOffers(welcome, "conversation.create"),
    noProjectChats: !!welcome && studioOffers(welcome, "conversation.create"),
    folderChats:
      !!welcome &&
      welcome.grant.owner &&
      studioOffers(welcome, "conversation.create") &&
      studioOffers(welcome, "files.listFolders"),
    newProjects:
      !!welcome &&
      welcome.grant.owner &&
      studioOffers(welcome, "conversation.create") &&
      studioOffers(welcome, "files.listFolders") &&
      studioOffers(welcome, "github.newProject"),
    gitClones,
    repositoryLists,
    githubSignIn:
      repositoryLists &&
      studioOffers(welcome!, "providers.signInStart") &&
      studioOffers(welcome!, "providers.signInWait") &&
      studioOffers(welcome!, "providers.signInCancel"),
    projects: !!welcome && studioOffers(welcome, "projects.list"),
    makeProjects:
      !!welcome && studioOffers(welcome, "projects.create") && studioOffers(welcome, "conversation.create"),
    scheduleAttachments:
      !!welcome &&
      welcome.capabilities.includes(STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY) &&
      studioOffers(welcome, "schedules.create") &&
      studioOffers(welcome, "uploads.begin"),
    schedulesOff: schedulesOffOf(welcome?.policy),
  };
}

const NOTHING = phoneChatOffers(null);

/**
 * A desktop's chat flags as its latest welcome says them, kept current: asks
 * the desktop's Studio to connect when nothing has been heard from it in this
 * run of the app, and reads each welcome after that. Everything is off until
 * the first one, and for no desktop at all.
 */
export function useChatOffers(
  target: DesktopTarget | null | undefined,
  /** What the screenshot harness offers in place of a desktop; the app never passes it. */
  override?: PhoneChatOffers | null,
): PhoneChatOffers {
  const baseUrl = target?.baseUrl;
  const deviceToken = target?.deviceToken;
  // A container chat's flags are its container's, and a machine chat's its
  // machine's, from the welcome of the server there.
  const container = target?.container;
  const machine = target?.machine;
  const studio = (base: string, token: string): DesktopTarget =>
    studioTargetOf({ baseUrl: base, deviceToken: token, container, machine });
  const welcome = useSyncExternalStore(
    (changed) =>
      baseUrl !== undefined && deviceToken !== undefined
        ? onDesktopWelcome(studio(baseUrl, deviceToken), changed)
        : () => {},
    () => (baseUrl !== undefined && deviceToken !== undefined ? desktopWelcome(studio(baseUrl, deviceToken)) : null),
  );
  useEffect(() => {
    if (baseUrl === undefined || deviceToken === undefined || welcome) return;
    // Only to hear its welcome: a desktop that cannot be reached leaves the flags off.
    desktopStudio(studio(baseUrl, deviceToken)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, deviceToken, container, machine, welcome]);
  return override ?? (welcome ? offersOf(welcome) : NOTHING);
}

/**
 * Several desktops' chat flags at once, for the chat list: a reader of each
 * desktop's latest, which changes whenever any of them says something new.
 * Asks no desktop to connect: the list's own read does that.
 */
export function useChatOffersOf(
  targets: readonly DesktopTarget[],
  override?: PhoneChatOffers | null,
): (target: DesktopTarget) => PhoneChatOffers {
  const [heard, setHeard] = useState(0);
  const keys = targets.map((target) => JSON.stringify(studioTargetOf(target))).join("\n");
  useEffect(() => {
    const stops = targets.map((target) =>
      onDesktopWelcome(studioTargetOf(target), () => setHeard((count) => count + 1)),
    );
    return () => {
      for (const stop of stops) stop();
    };
    // `keys` names the targets: a new array of the same desktops subscribes nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return useCallback(
    (target: DesktopTarget) => override ?? chatOffersNow(studioTargetOf(target)),
    // `heard` is what makes a new reader after a welcome.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [override, heard],
  );
}

/** Everything a desktop's chats may do, for the screenshot harness's fake desktop. */
export const ALL_CHAT_OFFERS: PhoneChatOffers = Object.freeze({
  ...(Object.fromEntries(Object.keys(NOTHING).map((name) => [name, name !== "downscale"])) as unknown as PhoneChatOffers),
  schedulesOff: null,
});

// One object per welcome, so a screen that reads the flags is not drawn again
// for a welcome that said nothing new.
const offered = new WeakMap<StudioWelcomeFrame, PhoneChatOffers>();
function offersOf(welcome: StudioWelcomeFrame): PhoneChatOffers {
  let offers = offered.get(welcome);
  if (!offers) {
    offers = phoneChatOffers(welcome);
    offered.set(welcome, offers);
  }
  return offers;
}

/** The latest flags for a desktop without subscribing: what a list read or a stream opened now goes by. */
export function chatOffersNow(target: DesktopTarget): PhoneChatOffers {
  const welcome = desktopWelcome(target);
  return welcome ? offersOf(welcome) : NOTHING;
}
