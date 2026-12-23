export const MAX_TEXT_FILE_READ_BYTES = 5 * 1024 * 1024
// The largest picture read to be looked at: the editor's preview and the
// pictures a chat shows under its steps.
export const MAX_IMAGE_DATA_URL_BYTES = 8 * 1024 * 1024
// The largest picture read to be attached to a message. It is not a model's
// budget: the composer shrinks the picture to the edge and the size that a
// model takes once it has the bytes. A Retina screenshot is often 8 to 15 MB,
// so the preview's ceiling refused pictures that would have fitted once they
// were shrunk. The bytes reach the window as base64 inside one protocol
// answer, which may be at most 32 MiB (`MAX_LOGICAL_FRAME_BYTES` in the
// server's RPC connection). A file of 20 MiB is a third larger once it is
// encoded, so it still fits with room to spare.
export const MAX_ATTACH_IMAGE_READ_BYTES = 20 * 1024 * 1024
// The largest video or sound that plays in a chat, held by the same answer.
export const MAX_MEDIA_READ_BYTES = 20 * 1024 * 1024
