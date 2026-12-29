# Project agents

Status: **built**, on the desktop, in a browser and on the phone, for a project of any paired machine. Where the code is:
`docs/feature-map.md` ("Projects"). How a sub-agent works in general: `docs/conversations.md` ("Subagents as full
chats").

A project is a name, a look, its repositories and one chat (`src/server/projects/`). The agent of that chat is the
project's agent. The person talks to it for as long as the project lives. It keeps the overview, and **threads** do the
work: sub-agents that it starts, each a chat of its own.

A dog bot (`long-lived-agents.md`) is a different thing: it wakes by itself and speaks when it has something to say.
A project's agent answers the person, and hears from its threads.

## 1. What makes a chat a project's

The project's file names its chat. `projects.ofChat` and `projects.ofThread` ask that file, so nothing below reads a
flag off a chat, and a chat cannot claim to be one. Everything that follows happens on the server that keeps the
project. A client learns what it draws from the wire, which is why a paired project looks like one of this computer.

## 2. What the agent is told

Its standing instructions (`projectInstruction` in `src/server/projects/project-agent.ts`) are the same for every turn,
so they stay in the provider's cache. They say what its part is, name its repositories, and set four rules: small things
itself and larger ones in a thread; never ask the person about a folder, a worktree, a branch, a model or an effort
level; short summaries with links; write down what must not be lost.

A thread has instructions of its own (`projectThreadInstruction`): keep a task list, because the person's view of the
thread is made from it, and end with a short report.

## 3. Threads

A thread is started with `subagent.start`, as any sub-agent is. For a project's agent it differs in four ways.

- **Eight at once, and then a queue.** An ordinary chat may run four, and a fifth is refused. A project's ninth waits,
  and starts by itself when one ends. They start in the order they were asked for: while one waits, a new one waits
  behind it, even if there is room at that moment. What waits is on the thread's own record, so it survives a restart. A
  waiting thread takes no message until it has started. Stopping or deleting it takes it out of the queue.
- **A worktree of its own** unless the agent says otherwise, in the project's first repository unless it names another.
  Where there is nothing to make one from (a folder without git, or a repository without a commit), the thread works in
  the folder itself. When a worktree could not be made for any other reason, the thread does not start, and the agent is
  told why: the person's own folder is not a fallback for a full disk.
- **The person's own words.** BuildDog, and not the agent, puts the messages that led to the thread in its first
  message, with the repository and what it builds on (`src/shared/project-thread.ts`). A summary by the agent
  would lose what the person cared about. A client takes that message apart again and draws the words as theirs. What
  another agent wrote to the chat, and what the person took back by rewinding, is not among them.
- **It outlasts a Stop.** Stopping the project's chat stops its answer, not eight pieces of work.

A thread's report reaches the project's agent as a message, so the agent never waits. A report that comes while the
project's chat has no session is kept for its next one. Deleting a project stops its threads, the waiting ones first, so
that none of them starts while the others go.

## 4. Memory

The conversation is shortened from time to time, so what matters is kept outside of it:

- **Notes** (`notes.md` in the project's folder): decisions, preferences and pitfalls, a line each. The agent changes
  one line at a time with `project.note`, so it cannot lose the rest by writing the file again. They end at 16,000
  characters, because they are sent with every new session. A file that somebody made longer by hand is cut there
  when it is sent, and the agent is told that it was.
- **Where the threads stand**, with their pull requests and artifacts, written by BuildDog from its own records. The
  agent does not have to keep it, and cannot get it wrong. A title is marked as a name and not an instruction.

Both go in front of the next message when a session starts and after the chat was shortened. The agent can read the
same at any time with `project.status`, and finds what was said with `project.search`. These tools answer the project's
agent only. A thread is refused: two writers would each tidy away what the other needs.

## 5. Shortening the chat

A project's chat compacts by itself whatever Settings says (`src/main/conversation-auto-compact.ts`):

| When                                                             | Why                                                           |
| ---------------------------------------------------------------- | ------------------------------------------------------------- |
| Idle, over 50,000 tokens, 5 minutes before a one-hour cache ends | It is cheap while the cache is warm, and dear once it is cold |
| A turn ends, over 150,000 tokens                                 | Every later turn pays for the size, however warm the cache is |

It never compacts in the middle of a turn, while a message waits, or while a question to the person is open, one of a
thread's included. Claude Code's own compaction when idle is off for these chats, so that the two do not both run. The
person can still read the whole history.

## 6. Where a thread opens

Beside its chat, never in its place. The owner's rule is that the middle is only ever the project's chat. All chats
work this way, because two behaviours for one click would have to be learned. `openSubagentView`
(`subagentViewStack.ts`) is the one way in, for a card, a name in the transcript, the details card and a link.

Under 860 pixels there is no room for two chats, so the thread covers its chat until it is closed. The phone always does
that. A workflow's board still takes the whole tab, since it is a drawing and not a chat.

A link from another chat opens the project's chat with the thread beside it (`openLinkedSubagent`).

Above a project's thread stand its state, its task list, its changes and its branch. Its changes open its own worktree's,
and not the project's folder's. No machine lists a thread among its chats, so the window asks a paired machine for the
thread's branch and changed files itself (`farSubagentCheckout.ts`).

## 7. The details card and the counts

The agent's card of a project's chat (`ProjectDetails.tsx`) shows the project and its threads, in the groups that a
person acts on: Waiting on you, Working, Ready to review, and Done, which is folded. A thread's one line is made from
its question, its task list and its pull request (`src/shared/conversation/projectThreads.ts`). No model writes it, so
it costs nothing and is never out of date. The desktop and the phone share these rules.

A thread is ready to review while it has an open pull request, or an artifact that is newer than the last thing the
person wrote in the project's chat. An artifact has no state of its own that could say "seen", and a person who goes on
talking has moved on. In a long chat the person's last message can be further back than what is read of the chat. What
was made before the first message that is read then counts as seen.

The card is open the first time that a project's chat is shown, and after that it stays as the person leaves it. Where
it does not fit, a row of small counts above the composer opens it.

## 8. Questions

A thread's question stands at the end of the project's conversation, with the thread's name, and is answered there. Its
answer then stays as a row of that conversation. The server writes it, as a `subagent_answered` event in the parent's
history (`src/main/subagent-answers.ts`), so every client shows the same row, and the project's agent does not have to
be told.

A question that closes by itself, because its turn was stopped or a rule answered it, leaves nothing behind.

On the desktop an approval stays above the composer, where every approval is, and leaves its row when it is answered.

## 9. Limits

- A question that was asked before the server restarted, and answered after it, leaves no row.
- In the modes that ask before an agent is started, a project's agent asks for each thread too. Whether a project
  should start its threads unasked is not decided.
- The width of the thread beside its chat cannot be dragged.
