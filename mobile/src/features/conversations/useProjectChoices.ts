import { useEffect, useState } from "react";

import type { DesktopWorkspace } from "../../api/tailnetWorkspaces";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { loadProjectPicks, rememberProjectPick } from "../../storage/projectPicks";
import { desktopStatus } from "../fleet/fleetLogic";
import { useChats } from "./ChatsContext";
import { pickableProjects, projectNewChatStart, type PickableProject, type ProjectPicks } from "./conversationListLogic";
import type { NewChatStart } from "./folderPickLogic";
import { newChatDesktops } from "./projectChoiceLogic";

export interface ProjectChoice {
  deviceId: string;
  desktopName: string;
  /** What the strip calls where the chat starts: the project's name, the folder's, or "No project". */
  projectName: string;
  start: NewChatStart;
}

type StartableDesktop = ReturnType<typeof useChats>["desktops"][number];

/**
 * The desktops that New lists. One that is not answering is there too, and is
 * offered only where this phone may start a chat on it (`canStart`).
 */
export function useNewChatDesktops() {
  const { desktops } = useChats();
  const { sessions } = useSessionData();
  return newChatDesktops(desktops, (deviceId) => {
    const paired = sessions.find((entry) => entry.deviceId === deviceId);
    return paired ? desktopStatus(paired) : null;
  });
}

export type ProjectGroup = {
  desktop: StartableDesktop;
  workspaces: readonly DesktopWorkspace[];
  projects: PickableProject[];
  /** `reading` only while there is nothing to show yet; `failed` when the desktop did not answer. */
  state: "reading" | "ready" | "failed";
};

// What each desktop answered last, so that the list opens whole while it is read again.
const lastRead = new Map<string, DesktopWorkspace[]>();

/**
 * The open projects of each desktop that this phone may start a chat on, the
 * ones used most first (`pickableProjects`). A desktop that counts no uses is
 * ordered by this phone's own picks, which `choose` remembers.
 */
export function useProjectChoices(): {
  groups: ProjectGroup[];
  choose: (desktop: StartableDesktop, project: PickableProject) => ProjectChoice;
} {
  const { desktops, apiFor } = useChats();
  const [read, setRead] = useState<Record<string, DesktopWorkspace[] | null>>({});
  const [picks, setPicks] = useState<ProjectPicks>({});

  useEffect(() => {
    let live = true;
    void loadProjectPicks().then((stored) => {
      if (live) setPicks(stored);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    for (const { deviceId, canStart } of desktops) {
      if (!canStart) continue;
      void Promise.resolve(apiFor(deviceId)?.listWorkspaces())
        .catch(() => undefined)
        .then((result) => {
          const listed = result?.ok ? (result.data ?? []) : null;
          if (listed) lastRead.set(deviceId, listed);
          if (live) setRead((current) => ({ ...current, [deviceId]: listed }));
        });
    }
    return () => {
      live = false;
    };
  }, [apiFor, desktops]);

  const groups = desktops
    .filter((desktop) => desktop.canStart)
    .map((desktop): ProjectGroup => {
      const answer = read[desktop.deviceId];
      const workspaces = answer ?? lastRead.get(desktop.deviceId);
      return {
        desktop,
        workspaces: workspaces ?? [],
        projects: pickableProjects(workspaces ?? [], picks[desktop.deviceId]),
        state: workspaces ? "ready" : answer === null ? "failed" : "reading",
      };
    });

  return {
    groups,
    choose: (desktop, project) => {
      void rememberProjectPick(desktop.deviceId, project.key);
      return {
        deviceId: desktop.deviceId,
        desktopName: desktop.name,
        projectName: project.projectName,
        start: projectNewChatStart(project, desktop.startsIn.folder),
      };
    },
  };
}
