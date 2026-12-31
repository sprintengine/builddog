import * as Crypto from "expo-crypto";
import * as LegacyFileSystem from "expo-file-system/legacy";

import { commentedPictures, visualKey, type CommentedPicture } from "../../../../src/shared/chat-quotes";
import type { ConversationApi } from "../../api/desktopConversations";
import { pictureMarker } from "../../components/document/pictureMarker";
import { artifactContentKey, knownArtifacts } from "./chatArtifacts";
import { bytesFromBase64, pictureTypeOf } from "./composerOptions";
import type { LiveConversationKey } from "./liveConversation";
import { pictureAt } from "./pictureAddresses";
import { rememberSentPhoto, sentPhotoEntries, sentPhotoUri } from "./sentPhotos";

// The pictures that a message's comments are on, sent with it: a copy of each
// with a ring at every spot (`commentedPictures`), uploaded as a photo is. They
// are made as the message goes, from what it says then, so a comment that was
// changed or taken out leaves no ring behind.

/** How long they may hold a message back; its comments then go as words alone. */
const MARKING_MS = 20_000;
/** How long the chat's machine has to say what the chat has saved. */
const LIST_MS = 5_000;
// The file's name is what tells a marked copy from a photo that the person
// attached, also after a restart, when only where each upload came from is kept.
const MARKED = "marked-comment-";

/** Whether an upload is a marked copy, which its comments make again and the message box does not show. */
export const isMarkedUpload = (uploadId: string): boolean => sentPhotoUri(uploadId)?.includes(`/${MARKED}`) ?? false;

/**
 * Uploads the marked copies that `message` needs, at most `room`, and answers
 * their ids in order. One that cannot be read, drawn or sent up is left out.
 * `stop` ends the wait early, with those that are ready by then.
 */
export async function uploadMarkedPictures(
  message: string,
  api: ConversationApi,
  chat: LiveConversationKey,
  room: number,
  stop?: Promise<void>,
): Promise<string[]> {
  const pictures = commentedPictures(message).slice(0, Math.max(0, room));
  if (!pictures.length) return [];
  let late = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const uploaded: string[] = [];
  const work = (async () => {
    for (const picture of pictures) {
      if (late) return;
      const id = await uploadMarked(picture, api, chat).catch(() => null);
      if (id === null) continue;
      if (late) api.discardUploads([id]);
      else uploaded.push(id);
    }
  })();
  const limit = new Promise<void>((resolve) => (timer = setTimeout(resolve, MARKING_MS)));
  await Promise.race([work, limit, ...(stop ? [stop] : [])]);
  clearTimeout(timer);
  late = true;
  return [...uploaded];
}

async function uploadMarked(picture: CommentedPicture, api: ConversationApi, chat: LiveConversationKey): Promise<string | null> {
  const from = await findPicture(picture.key, api, chat);
  const folder = LegacyFileSystem.cacheDirectory;
  if (!from || !folder) return null;
  const dataBase64 = await LegacyFileSystem.readAsStringAsync(from, { encoding: LegacyFileSystem.EncodingType.Base64 });
  const mediaType = pictureTypeOf(bytesFromBase64(dataBase64.slice(0, 24)));
  if (!mediaType) return null;
  const marked = await pictureMarker.mark({ mediaType, dataBase64 }, picture.rings);
  if (!marked) return null;
  const uri = `${folder}${MARKED}${Crypto.randomUUID()}.${marked.mediaType === "image/png" ? "png" : "jpg"}`;
  await LegacyFileSystem.writeAsStringAsync(uri, marked.dataBase64, { encoding: LegacyFileSystem.EncodingType.Base64 });
  const id = await api.uploadImage({ uri, name: picture.imageName, mediaType: marked.mediaType });
  rememberSentPhoto(id, uri);
  return id;
}

/** Where on the phone the picture is that a comment names by its key: one the chat drew, one it sent, or an artifact. */
async function findPicture(key: string, api: ConversationApi, chat: LiveConversationKey): Promise<string | null> {
  const drawn = pictureAt(key) ?? sentPhotoEntries().find(([, uri]) => visualKey(uri) === key)?.[1];
  if (drawn) return drawn;
  const { workspaceId, agentId } = chat;
  const listed = knownArtifacts(chat) ?? (await listArtifacts(api, { workspaceId, agentId }));
  for (const { id, format, versions } of listed)
    for (const { version } of format === "picture" ? versions : []) {
      if (visualKey(artifactContentKey(id, version)) !== key) continue;
      const read = await api.artifacts.read({ workspaceId, agentId }, id, version);
      return read.ok ? (read.uri ?? null) : null;
    }
  return null;
}

type Artifacts = Parameters<Parameters<ConversationApi["artifacts"]["follow"]>[1]>[0];

function listArtifacts(api: ConversationApi, key: { workspaceId: string; agentId: string }): Promise<Artifacts> {
  return new Promise((resolve) => {
    let stop: (() => void) | undefined;
    const done = (artifacts: Artifacts) => {
      clearTimeout(timer);
      // Told at once, it is told before there is a way to stop.
      queueMicrotask(() => stop?.());
      resolve(artifacts);
    };
    const timer = setTimeout(() => done([]), LIST_MS);
    stop = api.artifacts.follow(key, done);
  });
}
