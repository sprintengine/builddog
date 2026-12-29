# Changelog

## 0.1.0 (unreleased)

### Changed (the package's name)

- The package is published as `@builddog/conversation-view`. Before BuildDog it was
  named `@sprintengine/conversation-view`, a name it was never published under, so
  nothing outside this repository depended on it. Change the dependency in
  `package.json` and every import; nothing else changes. The other BuildDog
  packages that it depends on are named under `@builddog` too.

### Added

- What a sub-agent of the chat asked, with the person's answer, as one line.
- The line where a chat moved to another agent names that agent.
- `ConversationView`: one Studio conversation, read-only, drawn in a shadow
  root of its own (or in the page with `isolation="none"`), themed through
  `--se-*` tokens, its rows from `@sprintengine/conversation-timeline`.
- A side question the chat was asked is drawn where it was asked, closed
  under its question, and opens to show its answer.
