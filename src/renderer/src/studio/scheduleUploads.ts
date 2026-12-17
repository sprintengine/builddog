import { StudioError, type StudioClient } from '../../../../packages/client-runtime/src/public'
import {
  STUDIO_MAX_ATTACHMENT_BYTES,
  STUDIO_MAX_UPLOAD_BYTES,
  STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY,
} from '../../../../packages/studio-protocol/src/public'
import type { StudioScheduleFile } from '../../../../packages/studio-protocol/src/schedules'
import type { AttachedFileBytes } from '../../../shared/attached-files'
import { upload } from '../components/panels/agentChat/studioChat'
import { copy } from '../../../shared/copy'

// The pictures and files that New chat attaches to a schedule, sent up to the
// Studio that will keep them: this computer's own, a WSL distribution's, an
// SSH machine's or a paired desktop's. Each goes as a message's does
// (`uploads.*`), and `schedules.create` or `schedules.update` names it by its
// upload. That Studio keeps it with the schedule, in its own data folder.

/** A picture's bytes, or a file on this computer by its path. */
export type ScheduleFileSource =
  | { kind: 'picture'; mediaType: string; dataBase64: string; name?: string; byteLength: number }
  | { kind: 'file'; path: string }

/** What an edit sends of a schedule's pictures and files: the ones it keeps, by id, and new ones. */
export type ScheduleFilesEdit = { keep: readonly string[]; add: readonly ScheduleFileSource[] }

const MEGABYTE = 1024 * 1024

// Thrown as a refusal, so that its words reach the person as they are. A
// plain error would be taken for a machine that is away.
const refuse = (message: string) => new StudioError('invalid_params', message)

/** The decoded length of base64 text, without decoding it. */
const base64Bytes = (base64: string) =>
  Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)

/**
 * Send each one up to `client`'s Studio and answer the schedule's list of
 * them, in order. A file is read off this computer's disk first. One that is
 * too big is refused in words before it is sent, and on any failure what was
 * already sent is given back.
 */
export async function uploadScheduleFiles(
  client: StudioClient,
  sources: readonly ScheduleFileSource[],
  readFile: (path: string) => Promise<AttachedFileBytes> = (path) => window.api.readAttachedFile(path),
): Promise<StudioScheduleFile[]> {
  // A Studio too old to keep them would drop them and keep the schedule without them.
  if (sources.length > 0 && !client.supports(STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY))
    throw refuse(copy.studio.scheduleUploads.thatMachineCannotKeepThem)
  const source = () => Promise.resolve(client)
  const sent: string[] = []
  try {
    for (const entry of sources) {
      if (entry.kind === 'picture') {
        if (entry.byteLength > STUDIO_MAX_UPLOAD_BYTES)
          throw refuse(
            copy.studio.scheduleUploads.isTooBigToKeep(
              entry.name ?? copy.studio.scheduleUploads.aPicture,
              STUDIO_MAX_UPLOAD_BYTES / MEGABYTE,
            ),
          )
        sent.push(await upload(source, entry))
        continue
      }
      const read = await readFile(entry.path)
      if (!read.ok) throw refuse(read.message)
      if (base64Bytes(read.dataBase64) > STUDIO_MAX_ATTACHMENT_BYTES)
        throw refuse(copy.studio.scheduleUploads.isTooBigToKeepFile(read.name, STUDIO_MAX_ATTACHMENT_BYTES / MEGABYTE))
      sent.push(
        await upload(
          source,
          { mediaType: 'application/octet-stream', dataBase64: read.dataBase64, name: read.name },
          'attachment',
        ),
      )
    }
  } catch (error) {
    if (sent.length > 0) void client.request('uploads.discard', { uploadIds: sent }).catch(() => undefined)
    throw error
  }
  return sent.map((uploadId) => ({ uploadId }))
}

/** What a schedule's edit names: the ones it keeps by id, then the new ones by their uploads. */
export async function scheduleFilesEdit(
  client: StudioClient,
  edit: ScheduleFilesEdit,
  readFile?: (path: string) => Promise<AttachedFileBytes>,
): Promise<StudioScheduleFile[]> {
  return [...edit.keep.map((id) => ({ id })), ...(await uploadScheduleFiles(client, edit.add, readFile))]
}
