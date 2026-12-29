import type { StudioProject, StudioProjectChoices } from "../../../packages/studio-protocol/src/public";
import { newCommandId } from "./commandId";
import { desktopStudio, studioFailure, studioTargetOf, type DesktopStudioOptions, type DesktopTarget } from "./desktopStudio";
import type { ApiResult } from "./types";

// The person's projects on one server: a paired desktop, or a machine that the
// desktop carries the phone to. The chat list reads each server's with its
// chats (`ChatsContext`). A project's chat is started as any chat is, with the
// project named (`CreateConversationInput.projectId`).

export type ProjectsApi = {
  /** Every project of the server. Rejects when it does not answer. */
  list(): Promise<StudioProject[]>;
  create(choices: StudioProjectChoices): Promise<ApiResult<StudioProject>>;
  /** Change what is given and leave the rest. */
  update(id: string, choices: Partial<StudioProjectChoices>): Promise<ApiResult<StudioProject>>;
  /** Delete the project with its chat and the agents that the chat started. Its repositories stay. */
  delete(id: string): Promise<ApiResult<unknown>>;
  /** Stop one of its routines from starting by itself, or let it start again. */
  pauseRoutine(id: string, routineId: string, paused: boolean): Promise<ApiResult<unknown>>;
  deleteRoutine(id: string, routineId: string): Promise<ApiResult<unknown>>;
};

async function answered<T>(work: () => Promise<T>): Promise<ApiResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    const { errorCode, message } = studioFailure(error);
    return { ok: false, errorCode, message };
  }
}

export function createProjectsApi(target: DesktopTarget, options: DesktopStudioOptions = {}): ProjectsApi {
  const studio = studioTargetOf(target);
  const rpc = async () => (await desktopStudio(studio, options)).rpc;
  const command = <P extends object>(params: P) => ({ ...params, commandId: newCommandId() });
  return {
    list: async () => (await (await rpc())["projects.list"]({})).projects,
    create: (choices) => answered(async () => (await (await rpc())["projects.create"](command(choices))).project),
    update: (id, choices) =>
      answered(async () => (await (await rpc())["projects.update"](command({ id, ...choices }))).project),
    delete: (id) => answered(async () => (await rpc())["projects.delete"](command({ id }))),
    pauseRoutine: (id, routineId, paused) =>
      answered(async () => (await rpc())["projects.routine.pause"](command({ id, routineId, paused }))),
    deleteRoutine: (id, routineId) =>
      answered(async () => (await rpc())["projects.routine.delete"](command({ id, routineId }))),
  };
}
