# Architecture decision records

A decision record says what BuildDog's architecture should be, and why. Each
one records the **target**: the shape that the owner chose at that date. It
does not record what the code does at that date. A gap between the code and a
record is work to do, and it goes on the task board, not in a record.

## The rules

- **One decision for each record.** It is numbered in order and dated with the
  day it was accepted: `0001-one-app-across-machines.md`.
- **A record is not rewritten once it has been accepted.** A change of mind is
  a new record that names the one it supersedes. The old record's status line
  then names the new one. That status line is the only edit an old record gets.
- **`docs/architecture.md` is the summary of every record that is in force.**
  It describes the target as one whole, and each rule in it names its record.
  It is rewritten whenever a record is accepted or superseded, so it never
  disagrees with the records. Read it first. Read a record when you need the
  reason behind a rule.
- **A superseded record is history.** Never build from one. If a record's
  status says that it is superseded, follow the record that replaced it.

## The shape of a record

```markdown
# 0003. A short statement of the decision

Date: 2026-12-18
Status: Accepted. (Or: Superseded by 0007.) (Or: Proposed.)
Supersedes: 0002, when it does.

## Context

What forced a decision: the problem, and the constraints that matter.

## Decision

The target, stated as rules in the present tense: "A client does the
joining." Not a plan, and not a description of today's code.

## Consequences

What follows from it: what becomes easy, what becomes hard, and what has to
change to reach it.
```

## Older rulings

Before this folder existed, the owner's rulings were written into the design
documents where they applied, as "(owner ruling 2026-10-02)", and the server's
decisions are kept in `docs/design/studio-server/decisions.md`. They still
hold. A ruling becomes a record here when it is next changed or built upon.

## The records

| Record                                                                 | Date       | Status   |
| ---------------------------------------------------------------------- | ---------- | -------- |
| [0001. One app across every machine, joined by the client](0001-one-app-across-machines.md) | 2026-12-18 | Accepted |
| [0002. One door for each extension, merged by the client](0002-one-door-for-each-extension.md) | 2026-12-18 | Accepted |
| [0003. One home machine holds the person's settings](0003-one-home-machine-for-settings.md) | 2026-12-23 | Accepted |
| [0004. New dog bots live on the home machine](0004-new-dog-bots-live-on-the-home-machine.md) | 2026-12-24 | Accepted |
| [0005. Dog bots work with the person's other chats, through the home desktop](0005-dog-bots-work-with-other-chats.md) | 2026-12-24 | Accepted |
