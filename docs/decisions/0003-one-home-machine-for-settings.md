# 0003. One home machine holds the person's settings

Date: 2026-12-23
Status: Accepted.

## Context

Record 0001 says that servers do not know about each other, and that nothing
needs conflict resolution because no record exists on two servers. Settings
never fitted that. A person wants the same agent setup, machine names, saved
layouts and preferences on every computer, so the desktops came to trade them
directly, in three ways: whole agent setups by a history of versions, machine
names and layouts by the later clock time, and preferences by a push that never
reached another desktop. With no machine in charge, two desktops that changed a
setup apart had to stop and ask the person.

## Decision

- **The person chooses one of their desktops as the home machine.** It is
  chosen by hand and never elected. Two machines cannot tell "the other one is
  off" from "I am cut off", so an election between them could leave two in
  charge.
- **The home machine's copy of a setting is the one that counts.** Every other
  desktop sends its changes there and takes its settings from there. Two
  desktops that are not the home machine never trade settings with each other.
- **When both sides changed the same thing, the home machine wins.** What the
  other desktop loses is kept there as a backup. The person is told, and is not
  asked.
- **A desktop works from its last copy while the home machine is away.** Its
  changes wait, and go when the home machine is reached.
- **Only settings go through it.** Chats, projects, extension data, paths,
  agent sign-ins and pairings stay on the machine that they belong to, as 0001
  says.

This narrows one rule of 0001, "Servers do not know about each other", by one
more exception: a desktop's server asks the home machine's server for settings.
The rest of 0001 stands.

## Consequences

- One mechanism replaces three, and it needs no clocks and no version history.
- Nothing syncs until a home machine is chosen.
- A lost home machine is replaced by choosing another one.
- A desktop has to be paired so that it can reach the home machine.
