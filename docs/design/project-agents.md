# Project agents

Status: **built**, on the desktop, in a browser and on the phone, for a project of any paired machine. Where the code is:
`docs/feature-map.md` ("Projects"). How a sub-agent works in general: `docs/conversations.md` ("Subagents as full
chats").

A project is a name, a look, its repositories and one chat (`src/server/projects/`). The agent of that chat is the
project's agent. The person talks to it for as long as the project lives. It keeps the overview, and **threads** do the
work: sub-agents that it starts, each a chat of its own.

A dog bot (`long-lived-agents.md`) is a different thing: it has a computer of its own, and speaks when it has something
to say. A project's agent answers the person, hears from its threads, and does what its routines say (section 5).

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
- **A worktree of its own** unless the agent says otherwise. A project may have up to 20 repositories. Its instructions
  list them, and the agent names the one that the work is in (`repository`). Without a name it is the first of the list,
  also when the project's own chat runs in another folder, because the first may have been changed since.
  Where there is nothing to make one from (a folder without git, or a repository without a commit), the thread works in
  the folder itself. When a worktree could not be made for any other reason, the thread does not start, and the agent is
  told why: the person's own folder is not a fallback for a full disk. Two folders of one name are shown to the person
  with as much of their paths as tells them apart (`shop/api`, `admin/api`).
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

## 5. Routines

A person says "every weekday at nine, check the open pull requests", and the project's agent sets that up with
`routine.save`. It lists, pauses and deletes routines with the other `routine.*` tools. The person sees them in the
details card and on the phone's sheet, and pauses or deletes them there. There is no form: the agent is the way to make
or change one. Only the project's agent has these tools. A thread that asks is refused.

The project's file keeps them, and `src/server/projects/project-routines.ts` runs them. The schedule, the timer, the
limits, the tools and what is recorded of a run are the dog bots' own code (`src/server/residents/routine-book.ts`,
`routine-schedule.ts`, `routine-tools.ts`), so the two cannot drift apart.

When a routine is due, BuildDog sends its words to the project's chat, as a message of its own with the routine's name.
The agent is told to start a thread for anything that is more than a quick look. Such a thread has no "you said this",
because the person did not.

| What happens                                        | What the routine does                                           |
| --------------------------------------------------- | --------------------------------------------------------------- |
| The computer sleeps, or BuildDog is closed          | It runs once when it is back, however many times passed         |
| The agent is in a turn, or asks something           | It waits until the chat is free, and the card says so           |
| Something the person wrote waits in the chat        | It waits, so that the person is first                           |
| The plan's usage limit is reached                   | It waits until the limit resets                                 |
| It comes due again while it waits                   | It still runs once                                              |
| Two are due at once                                 | One after the other                                             |
| The clocks change                                   | It keeps its time on the clock, in the time zone it was made in |
| That time does not exist on the day of the change   | It runs just after the gap                                      |
| That time comes twice                               | It runs once, unless it runs every few minutes                  |
| It is paused, or moved to another time, as it waits | The time that was due is gone, also when it is resumed          |
| It was paused when it was due                       | Nothing, and nothing is made up when it is resumed              |
| The project's chat was deleted                      | The run fails, and the card says why                            |

It never goes into a running turn, because the agent would drop what it does for the person. The message carries a
command id made from the routine and its time, so a restart in the middle of a send cannot run it twice.

Two runs are at least 5 minutes apart, as a dog bot's are, and a project has at most 20 routines.

## 6. Shortening the chat

A project's chat compacts by itself whatever Settings says (`src/main/conversation-auto-compact.ts`):

| When                                                             | Why                                                           |
| ---------------------------------------------------------------- | ------------------------------------------------------------- |
| Idle, over 50,000 tokens, 5 minutes before a one-hour cache ends | It is cheap while the cache is warm, and dear once it is cold |
| A turn ends, over 150,000 tokens                                 | Every later turn pays for the size, however warm the cache is |

It never compacts in the middle of a turn, while a message waits, or while a question to the person is open, one of a
thread's included. Claude Code's own compaction when idle is off for these chats, so that the two do not both run. The
person can still read the whole history.

## 7. Where a thread opens

Beside its chat, never in its place. The owner's rule is that the middle is only ever the project's chat. All chats
work this way, because two behaviours for one click would have to be learned. `openSubagentView`
(`subagentViewStack.ts`) is the one way in, for a card, a name in the transcript, the details card and a link.

Under 860 pixels there is no room for two chats, so the thread covers its chat until it is closed. The phone always does
that. A workflow's board still takes the whole tab, since it is a drawing and not a chat.

A link from another chat opens the project's chat with the thread beside it (`openLinkedSubagent`).

Above a project's thread stand its state, its task list, its changes and its branch. Its changes open its own worktree's,
and not the project's folder's. No machine lists a thread among its chats, so the window asks a paired machine for the
thread's branch and changed files itself (`farSubagentCheckout.ts`).

A thread on another machine than the project's opens the same way. Its row names its place (`elsewhere`: the machine and
the chat's id there), and the window shows that chat by its address, over the same transport and in the same view as any
chat of that machine (`threadPlaces.ts`, `ListedSubagentChat` in `AgentChatView.tsx`). So the header, the task list, the
changes, the branch and the composer are the thread's own machine's. The project may itself be on a third machine, and
the thread on this one.

A client that does not reach the thread's machine shows the row with its last state all the same. Opened, it says which
machine the thread is on and where it can be opened. A tab in a browser is always such a client for a thread that is not
on the machine that served it. A thread whose chat is still to be made there says that too.

A thread on another machine is a chat in that machine's own list, and it would be listed twice. The project says which
chats those are (`StudioProject.threadsElsewhere`), and every client leaves them out of its lists of chats: the sidebar,
the phone's list, the palette and the `@` menu (`outsideProjects`, `chatsOutsideProjects`). Whatever names one, be it a
link, a notice, or a search that found something said in it, opens the project with the thread beside it. A machine that
does not say hides nothing: the chat is then an ordinary one in the list.

## 8. The details card and the counts

The agent's card of a project's chat (`ProjectDetails.tsx`) shows the project and its threads, in the groups that a
person acts on: Waiting on you, Working, Ready to review, and Done, which is folded. A thread's one line is made from
its question, its task list and its pull request (`src/shared/conversation/projectThreads.ts`). No model writes it, so
it costs nothing and is never out of date. The desktop and the phone share these rules.

A thread on another machine says which one in its line, and one whose machine is away says that it can't be reached and
what was last seen of it. Its artifacts are read from the machine that it runs on, and open in the same dialog with the
thread beside it.

A thread is ready to review while it has an open pull request, or an artifact that is newer than the last thing the
person wrote in the project's chat. An artifact has no state of its own that could say "seen", and a person who goes on
talking has moved on. In a long chat the person's last message can be further back than what is read of the chat. What
was made before the first message that is read then counts as seen.

The card is open the first time that a project's chat is shown, and after that it stays as the person leaves it. Where
it does not fit, a row of small counts above the composer opens it.

## 9. Questions

A thread's question stands at the end of the project's conversation, with the thread's name, and is answered there. Its
answer then stays as a row of that conversation. The server writes it, as a `subagent_answered` event in the parent's
history (`src/main/subagent-answers.ts`), so every client shows the same row, and the project's agent does not have to
be told.

A question that closes by itself, because its turn was stopped or a rule answered it, leaves nothing behind.

On the desktop an approval stays above the composer, where every approval is, and leaves its row when it is answered.

A thread on another machine asks in the project's chat too, with its machine beside its name. The client reads the
question from that machine and answers it there. One that does not reach the machine says where to answer instead of
showing buttons that would do nothing. Such a thread counts for the badge, and rings the phone, only while it waits for
the person: that it ended is news for the project's agent.

Deleting a project deletes the chats of its threads where their machine is reached. Where it is not, the chat stays there
as an ordinary chat. The dialog says so before anything is deleted (`projectDeleteWords`).

## 10. Threads on other machines: decided, not built

A thread runs on the machine that keeps the project. A project's agent can already start a chat on another machine
(`conversation.create` with an `environment` from `machine.list`), and link to it. That chat is an ordinary one, and no
thread of the project: the card does not list it, its question is not asked in the project's chat, and it does not
report back.

No chat record may name another machine (AGENTS.md), so a chat could not say that it belongs to a project elsewhere. The
place for it is the project's record: a list of addresses (`<environmentId>:<chatId>`) with the title that each was
started under. A client joins them, as it joins everything else. Listing them is the small part. It is left out because
a row that looks like a thread and does not behave like one is worse than none. It needs:

- **News from the other machine.** The server of the project has to learn that the chat ended, failed or asks something,
  with nobody's window open, and tell the agent. Today a server hears this of its own sub-agents only, and
  `conversation.wait` holds the agent's turn for as long as it waits. This is the piece to build first.
- **Its question and its state in a client that reaches one of the two.** A phone may be paired with the project's
  machine and not with the other. Either the project's server hands the state on, or the row says that it cannot tell.
- **The rest of a thread's rules**: the limit of eight, the queue, what happens when the project is deleted, and the
  state in the memory (section 4).

## 11. Limits

- A question that was asked before the server restarted, and answered after it, leaves no row.
- In the modes that ask before an agent is started, a project's agent asks for each thread too. Whether a project
  should start its threads unasked is not decided.
- The width of the thread beside its chat cannot be dragged.
- A routine runs on the machine that keeps the project, while BuildDog runs there. Nothing wakes a sleeping computer.
