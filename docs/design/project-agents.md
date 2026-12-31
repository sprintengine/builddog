# Project agents

Status: **built**, on the desktop, in a browser and on the phone, for a project of any paired machine. Where the code is:
`docs/feature-map.md` ("Projects"). How a sub-agent works in general: `docs/conversations.md` ("Subagents as full
chats").

A project is a name, a look, its repositories and one chat (`src/server/projects/`). The agent of that chat is the
project's agent. The person talks to it for as long as the project lives. It keeps the overview, and **threads** do the
work: sub-agents that it starts, each a chat of its own, on this machine or on another (section 10).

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
thread is made from it, and end with a short report. A thread on another machine reads them in its first message
(`<your-part>`), since the server there does not know that it belongs to a project. A client leaves that part out.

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

A thread's report reaches the project's agent as a message, so the agent never waits. A thread may end its turn with a
command still running, and the command's end wakes it. What it says then is its new report: it takes the place of the one
before, and the agent is sent it once. An agent that was too busy to be sent the one before gets both. The thread reads as done in between, because an agent may also leave a server
running. A report that comes while the
project's chat has no session is kept for its next one. Deleting a project stops its threads, the waiting ones first, so
that none of them starts while the others go.

## 4. Memory

The conversation is shortened from time to time, so what matters is kept outside of it:

- **Notes** (`notes.md` in the project's folder): decisions, preferences and pitfalls, a line each. The agent changes
  one line at a time with `project.note`, so it cannot lose the rest by writing the file again. They end at 16,000
  characters, because they are sent with every new session. A file that somebody made longer by hand is cut there
  when it is sent, and the agent is told that it was.
- **Where the threads stand**, with their pull requests and artifacts, written by BuildDog from its own records. The
  agent does not have to keep it, and cannot get it wrong. A title is marked as a name and not an instruction. A thread on
  another machine says which, and whether that machine is reached.

Both go in front of the next message when a session starts and after the chat was shortened. The agent can read the
same at any time with `project.status`, and finds what was said with `project.search`. These tools answer the project's
agent only. A thread is refused: two writers would each tidy away what the other needs.

## 5. Routines

A person says "every weekday at nine, check the open pull requests", and the project's agent sets that up with
`routine.save`. It lists, pauses and deletes routines with the other `routine.*` tools. The person sees them in the
Work tab and on the phone's sheet, and pauses or deletes them there. There is no form: the agent is the way to make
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
| The agent is in a turn, or asks something           | It waits until the chat is free, and the Work tab says so       |
| Something the person wrote waits in the chat        | It waits, so that the person is first                           |
| The plan's usage limit is reached                   | It waits until the limit resets                                 |
| It comes due again while it waits                   | It still runs once                                              |
| Two are due at once                                 | One after the other                                             |
| The clocks change                                   | It keeps its time on the clock, in the time zone it was made in |
| That time does not exist on the day of the change   | It runs just after the gap                                      |
| That time comes twice                               | It runs once, unless it runs every few minutes                  |
| It is paused, or moved to another time, as it waits | The time that was due is gone, also when it is resumed          |
| It was paused when it was due                       | Nothing, and nothing is made up when it is resumed              |
| The project's chat was deleted                      | The run fails, and the Work tab says why                        |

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

In the Work tab, at the right of the project's chat (section 8). The owner's rule is that the middle is only ever the
project's chat. Every place that makes a tab for an agent asks first whether the agent is a sub-agent
(`agentTabReveal.ts`), and a saved layout that has such a tab opens without it. The thread takes the place of the tab's home page, with a Back button, so the list and what it lists are
never on the screen twice. `openSubagentView` (`subagentViewStack.ts`) is the one way in, for a row, a card, a name in the
transcript and a link, and each brings the right side back where the person had hidden it. A workflow's board opens there
too. A link from another chat opens the project first (`openLinkedSubagent`).

An ordinary chat's sub-agents open in its Work tab in the same way (owner ruling 2026-12-31). Only a workflow's board
keeps the whole tab of an ordinary chat, because it is too wide for the side.

At the top of a thread stand Back and its name. The way that it runs (its CLI, its model, how long it has been at it) is
the project's agent's to choose, and where it works is not the person's to know, so the thread has no line for the one
and no rows for its changes and its branch. What it changed is behind a "⋯", which is there only while there is
something in it. The branch and the changed files of a thread on a paired machine are asked of that machine
(`farSubagentCheckout.ts`), because no machine lists a thread among its chats. Its tasks and its pull requests are pills
just above its message box, as in every other chat.

The keyboard goes along: to the thread's message box as it opens, to its row in the list on the way back, and to the
button that brings the right side back when that is hidden.

On the phone a thread has a screen of its own over the project's chat, as before, with its tasks and its pull requests as
pills above the message box. The page behind its name leaves out the model, the branch and the changed files. The phone
has no Work tab, because it has one column: the project's sheet is its home page.

A thread on another machine than the project's opens the same way. Its row names its place (`elsewhere`: the machine and
the chat's id there), and the window shows that chat by its address, over the same transport and in the same view as any
chat of that machine (`threadPlaces.ts`, `ListedSubagentChat` in `AgentChatView.tsx`). So the name, the tasks, the
pull requests, the changes and the composer are the thread's own machine's. The project may itself be on a third machine, and
the thread on this one.

A client that does not reach the thread's machine shows the row with its last state all the same. Opened, it says which
machine the thread is on and where it can be opened. A tab in a browser is always such a client for a thread that is not
on the machine that served it. A thread whose chat is still to be made there says that too.

A thread on another machine is a chat in that machine's own list, and it would be listed twice. The project says which
chats those are (`StudioProject.threadsElsewhere`), and every client leaves them out of its lists of chats: the sidebar,
the phone's list, the palette and the `@` menu (`outsideProjects`, `chatsOutsideProjects`). Whatever names one, be it a
link, a notice, or a search that found something said in it, opens the project with the thread in its Work tab. A machine that
does not say hides nothing: the chat is then an ordinary one in the list. A thread is known by its agent from the moment
it is asked for, before its chat has an id, so it is not in that list while it is being made either.

The same holds once the project's machine has been away for about 10 seconds (`EnvironmentRows.away`). The project then
opens nothing, and its thread on a machine that does answer may be waiting for the person. So the lists, the links and
the next waiting chat (`projectsModel.ts`, `remoteSessionsModel.ts`) treat it as an ordinary chat there until the
project's machine is back. Otherwise nobody could find or answer it.

## 8. The Work tab and the counts

Every chat has the same right side (owner ruling 2026-12-31), and a project's was the first. It is a strip of tabs beside the chat, one of which is **Work**. The others are the tools
that any chat has, and they open there, beside it. They are the tabs of the chat's own layout (`paneDock.ts`), so they are dragged,
closed and reopened like any tab. The row of tabs has no ground and no line of its own: it stands on the tab that is in
front, whose content starts below the row and scrolls there. Work is there the first time that a project's chat is drawn, and an
ordinary chat gets it when it is first asked for. A person who closes it
gets it back from the "+", from the button at the top right, or by opening a thread.

In an ordinary chat the tab's home page (`ChatDetails.tsx`) says what the agent is, and lists its sub-agents, what they
made, what changed and where, and the tokens. A project's (`WorkHome.tsx`, `ProjectDetails.tsx`) shows the project and its threads, in the groups
that a person acts on: Waiting on you, Working, Ready to review, and Done, which is folded. A thread that an error
stopped waits on the person too, because it goes no further by itself. Under the threads stand the artifacts and the
routines. What the project's agent may do without asking is in the message box's model menu, as in any chat, and not
here. Each thread is one line: its logo, its name, and at the right end a small picture of the newest thing that it made
and the glyph of its pull request. One that works or waits says so in a line under its name, and one that is done has
nothing there (`WorkAgentRow.tsx`). That line is made from
its question, its task list and its pull request (`src/shared/conversation/projectThreads.ts`). No model writes it, so
it costs nothing and is never out of date. The desktop and the phone share these rules.

A thread on another machine says which one in its line, and one whose machine is away says that it can't be reached and
what was last seen of it. Its artifacts are read from the machine that it runs on, and open as tabs in the same side.

An artifact and a page that an agent works in are tabs of the side too (`ArtifactTab.tsx`, `browser/agentPage.ts`). An
agent's page comes forward once, the first time that the agent uses it, and only where the side is on the screen beside
the chat. It never opens a side that the person closed and never covers the chat. The page loads and the agent can work
in it all the same. A page that the person opens comes forward and brings the side with it.

A thread is ready to review while it has an open pull request, or an artifact that is newer than the last thing the
person wrote in the project's chat. An artifact has no state of its own that could say "seen", and a person who goes on
talking has moved on. In a long chat the person's last message can be further back than what is read of the chat. What
was made before the first message that is read then counts as seen.

The button at the top right hides the whole right side and brings it back, with its tabs and the open thread as they were
(`chatSide.ts`). Whether it is shown is kept with the chat's view (`paneState.open`), and so are its tabs, so a
restart finds them. The open thread is not kept: after a restart the tab is on its home page. Under 860 pixels there is
no room for the chat and its right side, so the side takes the chat's place when it is asked for, and a project always
opens on its chat there.

While the home page is not on the screen, a row of small counts above the composer says how much goes on, and opens it.

The project's row in the sidebar and on the phone counts the threads that are at work, and not the project's own agent.
While that agent alone is replying, the row says "Working" without a number (`projectWorkOf` in
`src/shared/conversation/activity.ts`).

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

## 10. Threads on other machines

The project's agent can give a thread to any machine that its computer reaches: a paired desktop, an SSH machine, a WSL
distribution, or a container made for that thread alone. It names a machine from `machine.list` (`machine`) or a place
from `container.places` (`container`) in `subagent.start`, and everything else in this document stays as it is. The
person asks in their own words ("try it on Windows too"), and the agent does the naming.

**What it is.** On its machine such a thread is an ordinary chat, made with `conversation.create` as a window makes one.
It appears in that machine's list under the thread's name, and no window there opens it by itself.
That machine's server knows nothing of the project. No chat record may name another machine (AGENTS.md), so the
project's own record does: `project.json` lists each such thread by its address, with the last that was heard of it
(`elsewhere-record.ts`). It is kept in the shape of a sub-agent's record. So the queue, the tools, the notices, the
rows in the panel and the memory read it by the rules that they have for a thread at home, through one view of both
(`every-subagent.ts`). There is no second set of rules.

**How its news arrives.** The project's server is a client of the other machine (`elsewhere-threads.ts`), with nobody's
window open. It follows the thread's transcript by the stream that a window uses, and hands each event to the same code
that follows a thread at home. So its end, its failure and its question reach the record, the row and the agent the
same way, with its report. An agent that has no session at that moment, because this server started again meanwhile, is
opened for the news. Nothing here polls: a list is read again when that machine says that it changed.

**When the machine is away.** A lost connection ends nothing. The row says `away` with what was heard last, and the
machine is tried again, after 5 seconds at first and every 5 minutes at most, and at once when anything else on this
computer reaches it. What happened meanwhile is read then, once, by the numbers of the events. The same holds after a
restart of either server. A machine that keeps its connection and still does not do what it is asked (it is busy, or
breaks over the request) is asked again after 5 seconds, then 10, five times in all, and then the thread has failed in
that machine's words. A turn that a restart of the other machine cuts off is sent on by that machine itself, as any
chat's there, and the agent hears only of the end.

| What happens                                             | What the project does                                           |
| -------------------------------------------------------- | --------------------------------------------------------------- |
| The connection goes while the thread is being started    | It is asked for again under the same id, so there is one chat   |
| It goes while the repository is looked for or cloned     | The thread waits, or its start is refused if it was just asked  |
| It goes while the thread gets its next task              | The task is sent again under the same id                        |
| A thread waits in the queue for a machine that is away   | The ones behind it go first, and it starts when that is back    |
| A person deletes the thread's chat there                 | The thread failed, and says why. One that had ended is unlisted |
| A person gives the chat another name there               | The thread has that name                                        |
| A person writes to the chat there after the thread ended | It is their conversation, and no new report                     |
| Its own background work wakes it after it ended          | What it says then is its new report                             |
| The machine is paired again                              | It is the same machine, by its id                               |
| BuildDog is installed anew there, so that its id is new  | The thread stays away. It can be stopped here                   |
| BuildDog here is closed while a container is being made  | The thread failed, and says so: made twice, there would be two  |

**The limit.** Eight at once and one queue, for the threads at home and elsewhere together, because the limit is there
for the person's plan and attention, not for one computer. A thread whose machine is away holds no place.

**The repository.** A thread works in a clone of the same repository on its machine, found by its remote
(`elsewhere-repository.ts`): the one that machine uses most, or else one that a project there names. Without one it is
cloned there, where New chat would clone it, under a name of its own (`acme-storefront`) where another folder has the
repository's. Of a fork, the fork is cloned, because what the agent pushed is there. A paired desktop lets only its own person clone into it, so there the agent
is told what to do instead. A password in the remote's address is not sent, nor a name in one that is not over SSH. The thread gets a worktree of its
own, as at home. It has only what was pushed, and the agent sees only what the thread pushes. Both are told so.

**What may be done.** The thread runs no looser than the agent that started it, and the other machine holds it to that,
beside what its pairing grants this computer. An agent in a chat that a paired device started cannot go on from here to a
paired desktop, as with every tool that reaches one. A server that reaches no other machine says so in words.

**Deleting.** A deleted project stops these chats and deletes them, where their machine is reached within 15 seconds.
Where it is not, the chat stays there as an ordinary one. The dialog says so before. A container made for a thread is
stopped with its chat gone and stays listed in Settings › Machines, as after any chat that is deleted from elsewhere
(`container-chats.md`).

## 11. Limits

- A question that was asked before the server restarted, and answered after it, leaves no row. One of a thread on another
  machine does.
- `project.search` does not find what was said in a thread on another machine.
- A thread on another machine that waits for a usage limit to reset does not say when that is.
- In the modes that ask before an agent is started, a project's agent asks for each thread too. Whether a project
  should start its threads unasked is not decided.
- The width of the thread beside its chat cannot be dragged.
- A routine runs on the machine that keeps the project, while BuildDog runs there. Nothing wakes a sleeping computer.
