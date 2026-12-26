// The package's entry: the whole conversation contract. The phone app imports
// it from this repository's source, as the desktop does, so both build against
// the same files. A desktop and a phone still run different versions of it,
// which is what the lane's capabilities are for (docs/compatibility.md).
export * from './index.js'
export * from './serverFrames.js'
export * from './events.js'
export * from './commands.js'
export * from './handshake.js'
export * from './clientFrames.js'
export * from './agentReads.js'
// What a client's composer reads from the desktop beside the socket.
export * from './composerReads.js'
// What a plugin's skill wears: its plugin's glyph or picture, and the rules for both.
export * from './skillArtwork.js'
// A chat's changes, read as the desktop's own Diff tab reads them.
export * from './checkoutChanges.js'
// How a tool step is worded and toned, which every view of a conversation shares.
export * from './presentation.js'
// Which steps used the chat's knowledge base, and what a view lists of them.
export * from './knowledgeSteps.js'
// A live session's summary and what its session methods answer.
export * from './sessions.js'
// What a message carries beside its words: mentions and files attached by path.
export * from './messageParts.js'
// One message a person sends a chat, every way it travels.
export * from './send.js'
// How a message's words are trimmed, the same wherever it is sent, held or looked for.
export * from './messageText.js'
// The UTF-8 length a send is held to, counted the same in every client.
export * from './decode.js'
// What went wrong, as a kind: a failed turn, a sub-agent that ended, a CLI update.
export * from './failure.js'
