import type { StudioClient } from "../../../packages/client-runtime/src/public";
import type { ConversationSubagent } from "../../../packages/conversation-protocol/src/public";
import { STUDIO_ARTIFACTS_CAPABILITY, type StudioArtifact } from "../../../packages/studio-protocol/src/public";
import { carriedEnvironmentOf, studioFailure, type DesktopTarget } from "./desktopStudio";
import { followTopic } from "./followTopic";

// What a chat's agent made and named for the person (`artifact.save`), on the
// BuildDog that the chat lives on: a page, a document, a diagram or a
// picture, with every version that is kept. The list of one chat is followed
// with `artifacts.list`, and one version's content is read with
// `artifacts.read`. Both go through the chat's own connection, so a chat on
// any of a desktop's machines reads as the desktop's own does.

type ChatRef = { workspaceId: string; agentId: string };

/**
 * One version of an artifact, or the sentence for the person that says why
 * there is none. A picture is a file on the phone (`uri`), and has no text.
 */
export type ArtifactRead =
  | { ok: true; text: string; uri?: string }
  | { ok: false; /** It is not kept any more, so asking again finds nothing. */ gone: boolean; message: string };

export type ArtifactsApi = {
  /** Hear everything that a chat's agent saved, at once and on each change, until the returned stop is called. */
  follow(key: ChatRef, onArtifacts: (artifacts: readonly StudioArtifact[]) => void): () => void;
  read(key: ChatRef, artifactId: string, version: number): Promise<ArtifactRead>;
  /**
   * The chats that one chat started, as its server lists them now. No list of
   * chats has a sub-agent's, so the one that owns an artifact is found here.
   */
  subagents(key: ChatRef): Promise<readonly ConversationSubagent[]>;
};

/** How long a chat's server has to name its sub-agents. */
const SUBAGENTS_WAIT_MS = 15_000;

export function createArtifactsApi(
  target: DesktopTarget,
  studio: () => Promise<StudioClient>,
  /** Writes a picture's bytes to a file on the phone, under a name that says which picture it is, and answers where. */
  keepPicture: (name: string, picture: { mediaType: string; dataBase64: string }) => Promise<string>,
): ArtifactsApi {
  const refOf = ({ workspaceId, agentId }: ChatRef) => ({ workspaceId, agentId });
  return {
    follow: (key, onArtifacts) =>
      followTopic(target, studio, (client, current) =>
        // A link can name a chat on any BuildDog, and not every one keeps them.
        client.supports(STUDIO_ARTIFACTS_CAPABILITY)
          ? client.subscribe(
              "artifacts.list",
              { key: refOf(key) },
              {
                onPayload: ({ artifacts }) => {
                  if (current()) onArtifacts(artifacts);
                },
              },
            )
          : () => undefined,
      ),
    async read(key, artifactId, version) {
      try {
        const read = await (await studio()).request("artifacts.read", { key: refOf(key), artifactId, version });
        if (!read.mediaType) return { ok: true, text: read.content };
        const place = [target.baseUrl, carriedEnvironmentOf(target) ?? "", key.workspaceId, key.agentId];
        const uri = await keepPicture([...place, "artifact", artifactId, version].join("\n"), {
          mediaType: read.mediaType,
          dataBase64: read.content,
        });
        return { ok: true, text: "", uri };
      } catch (error) {
        const { code, message } = studioFailure(error);
        return { ok: false, gone: code === "not_found", message };
      }
    },
    subagents: (key) =>
      new Promise((resolve) => {
        // The first word may come before `followTopic` has handed back its stop.
        let stop: (() => void) | null = null;
        let done = false;
        const settle = (subagents: readonly ConversationSubagent[]) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          stop?.();
          resolve(subagents);
        };
        const timer = setTimeout(() => settle([]), SUBAGENTS_WAIT_MS);
        stop = followTopic(target, studio, (client) =>
          client.subscribe("conversation.subagents", { key: refOf(key) }, { onPayload: ({ subagents }) => settle(subagents) }),
        );
        if (done) stop();
      }),
  };
}
