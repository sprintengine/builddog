import { useCallback, useEffect, useRef, useState } from "react";

import { loadProjectPicks } from "../../storage/projectPicks";
import { useChats } from "./ChatsContext";
import type { ProjectChoice } from "./ChooseProjectScreen";
import { latestProjectPick, pickableProjects, projectNewChatStart } from "./conversationListLogic";

/**
 * The project this phone last chose for a new chat, while its desktop still
 * offers it; null until that is known, and when there is none. It is read
 * ahead, so that the chat list's + never waits on a desktop. `refresh` reads
 * it again, for the chat list coming back to the front.
 */
export function useLastProject(): { lastProject: ProjectChoice | null; refresh: () => void } {
  const { desktops, apiFor } = useChats();
  const [lastProject, setLastProject] = useState<ProjectChoice | null>(null);
  const latest = useRef({ desktops, apiFor });
  latest.current = { desktops, apiFor };
  const reads = useRef(0);

  const refresh = useCallback(() => {
    const read = ++reads.current;
    void (async () => {
      const startable = latest.current.desktops.filter((desktop) => desktop.canStart);
      const picks = await loadProjectPicks();
      const pick = latestProjectPick(picks, startable.map((desktop) => desktop.deviceId));
      const desktop = startable.find((candidate) => candidate.deviceId === pick?.deviceId);
      const listed = pick ? await latest.current.apiFor(pick.deviceId)?.listWorkspaces().catch(() => null) : null;
      if (read !== reads.current) return;
      const project =
        pick && listed?.ok
          ? pickableProjects(listed.data ?? [], picks[pick.deviceId]).find((candidate) => candidate.key === pick.projectKey)
          : undefined;
      setLastProject(
        project && desktop
          ? {
              deviceId: desktop.deviceId,
              desktopName: desktop.name,
              projectName: project.projectName,
              start: projectNewChatStart(project, desktop.startsIn.folder),
            }
          : null,
      );
    })();
  }, []);

  // Again when the desktops that may start a chat change, and once they are first known.
  const startable = desktops
    .filter((desktop) => desktop.canStart)
    .map((desktop) => desktop.deviceId)
    .join("\n");
  useEffect(refresh, [refresh, startable]);
  return { lastProject, refresh };
}
