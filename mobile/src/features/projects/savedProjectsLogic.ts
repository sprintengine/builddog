import type { PhoneProject } from "./phoneProjects";

// The projects as this phone last drew them, saved so that the next launch
// shows them with the chats under them, while the desktops are asked. The file
// itself is `storage/savedChatList.ts`. Pure, for the regression suite.

/** Raised when a saved project's shape changes: a file from another version is not read. */
const VERSION = 1;

export const projectsToSave = (projects: readonly PhoneProject[]): string => JSON.stringify({ version: VERSION, projects });

function isSavedProject(value: unknown): value is PhoneProject {
  if (!value || typeof value !== "object") return false;
  const project = value as Partial<PhoneProject>;
  return (
    [project.id, project.name, project.glyph, project.deviceId, project.machineName].every((text) => typeof text === "string") &&
    [project.hue, project.sortOrder, project.createdAt].every((number) => typeof number === "number") &&
    Array.isArray(project.repositories) &&
    typeof project.work?.state === "string" &&
    typeof project.work.working === "number"
  );
}

/** The projects in a saved file, as an old reading: what worked when it was saved may be long over. */
export function projectsFromSaved(text: string): PhoneProject[] {
  try {
    const saved = JSON.parse(text) as { version?: unknown; projects?: unknown };
    if (saved.version !== VERSION || !Array.isArray(saved.projects)) return [];
    return saved.projects.filter(isSavedProject).map((project) => ({ ...project, lastKnown: true }));
  } catch {
    return [];
  }
}
