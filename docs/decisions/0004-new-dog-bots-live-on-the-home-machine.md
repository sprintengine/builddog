# 0004. New dog bots live on the home machine

Date: 2026-12-24
Status: Accepted.

## Context

Dog bots are the person's long-lived agents. Each desktop kept its own: its
own switch, its own list and its own container. A person with three computers
could make them on all three, under three headings, and had to remember which
one lived where. They sign in to websites on the container that they share, so
each computer with dog bots was also one more place to sign in.

Record 0003 gave the person a home machine, and said that only settings go
through it.

## Decision

- **A new dog bot is made on the home machine,** from every desktop and from
  the phone. There is one way to make one, and no choice of computer.
- **While no home machine is chosen, it is made on the desktop at hand:** the
  window's own, or the one that the phone is looking at.
- **The client asks the home machine itself.** A client already reaches every
  desktop of its person's, so no server asks another one. The home machine is
  where the client sends the request. It does not carry it.
- **A dog bot stays where it was made.** Choosing another home machine moves
  none, and those that live on another desktop keep working there.
- **Every dog bot is in one list.** The list names a computer only for a dog
  bot that does not live on the home machine.
- **The switch stays each desktop's own.** Settings shows the home machine's,
  since that is the one that lets a new one be made. A desktop where they were
  turned on or off before shows its own as well.
- **While the home machine can't be reached, none is made.** The app says so,
  and does not make it on another computer instead.

This adds one thing to what 0003 uses the home machine for. The rest of 0003
stands: settings are all that desktops trade through it, and chats, projects,
extension data, paths, sign-ins and pairings stay on their own machine.

## Consequences

- A person signs in to a website once for all of their new dog bots.
- The home machine has to be on for a new one to be made, and for those that
  live there to work. A computer that stays on is the best one to choose.
- The home machine needs Docker, which the other desktops then do not.
- Dog bots that a person already has on two computers stay on both, until the
  person deletes some.
