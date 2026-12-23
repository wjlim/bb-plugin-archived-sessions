---
name: archived-sessions
description: List archived bb threads grouped by project and restore one, with `bb archived-sessions`. Use when the user asks what sessions were archived, wants to find an old archived thread, or wants to unarchive one.
---

# Archived sessions

- `bb archived-sessions list [--project <id>] [--search <text>] [--json]` — archived threads grouped by project, most recently archived first. `--search` matches title or thread id.
- `bb archived-sessions restore <thread-id>` — unarchive a thread.

Open a thread from its id with `@thread:<id>`. Restoring changes the thread's state; do it only when asked.
