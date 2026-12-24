# 0005. Dog bots work with the person's other chats, through the home desktop

Date: 2026-12-24
Status: Accepted.

## Context

Dog bots live in one container on the person's home machine. The server in
there reaches no other machine and no project, so a dog bot could look after a
website and could not ask the agent in a project to fix it. The owner decided
that dog bots work with all of the person's agents, on all of their machines.

They also read the open web and run with no approval cards. A page can trick
one, so whatever they are given, such a page is given too.

## Decision

- **The home desktop does the work.** It offers its own tools to the server in
  the container, over the owner connection that it already has there, and runs
  them itself. Nothing that opens a machine goes into the container.
- **Only what is on a list is offered,** by tool and by parameter
  (`OFFERED` in `src/server/residents/chat-tools.ts`). They see machines,
  projects and chats, and they start, read, message, wait for and stop chats.
  They get no terminal, no pairing, no extension, no setting, no sign-in and
  no browser of the desktop's.
- **One switch for all of them, off at first,** in Settings, and a policy key,
  `limits.longLivedAgents.workWithChats`.
- **A chat that they start never has full access.** It runs at the person's own
  level for that agent, and one level below full access at most. An agent that
  cannot be held to that level is refused.
- **A chat that has full access takes a message only after the person said
  yes** to that chat for that dog bot. So does a chat that is left to its
  agent's own settings, because those may give it full access. The person's own client gives the yes to
  the home desktop, and it holds until they take it back.
- **What they send says that a dog bot sent it.**

The limits are held on the home desktop. The dog bot's instructions repeat them
only so that it can explain itself.

## Consequences

- With the switch on, a dog bot that was tricked can read every chat that the
  home desktop reaches, and it has a browser to carry that away with. The
  switch says so, and it is why it is off at first.
- It can also ask any chat below full access to do harm. That chat's own
  approvals are then what stands in the way.
- Which dog bot calls is proved by the container's server. They share one user,
  so a yes or a limit for one of them is not a wall against another.
- Work goes only as far as the home desktop reaches. A machine that is off, or
  that it is not paired with, is not there for a dog bot either.
