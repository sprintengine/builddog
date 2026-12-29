import type { ComponentProps } from "react";

import { folderName } from "../conversations/folderPickLogic";
import { NewChatScreen } from "../conversations/NewChatScreen";
import type { PhoneProject } from "./phoneProjects";

const nowhere = () => undefined;

/**
 * A project that nothing was said in yet: New chat's page with the project's
 * tile and name on it. The first message starts the project's one chat, in its
 * first repository, and every message after that goes to the same chat.
 */
export function ProjectStartScreen({
  project,
  folder,
  onBack,
  ...started
}: {
  project: PhoneProject;
  /** Where its chat will run; a project with no repository has a folder of its own made for it. */
  folder: string | undefined;
  onBack: () => void;
} & Pick<ComponentProps<typeof NewChatScreen>, "onStarted" | "onStarting" | "onStartRefused">) {
  return (
    <NewChatScreen
      {...started}
      // The project says where it runs, so no screen comes back here with a place.
      choice={project}
      desktopName={project.machineName}
      deviceId={project.deviceId}
      onCancel={onBack}
      onImportFromGit={nowhere}
      onNewProject={nowhere}
      onOpenFolder={nowhere}
      project={project}
      projectName={folder ? folderName(folder) : project.name}
      start={folder ? { kind: "folder", folder, repository: true } : { kind: "none" }}
    />
  );
}
