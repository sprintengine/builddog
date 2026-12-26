# The BuildDog server in WSL: the manual checklist

These checks need a real Windows PC with WSL 2. Every WSL distribution's
chats run on a BuildDog server inside it: there is no switch and no
one-process-per-chat path. The phase 7 spec asks
for this checklist (`docs/design/studio-server/phase-7-wsl-server.md`, section
9.3); this file turns it into steps. Owner ruling 2026-10-02 (decision R72):
the checklist is run by hand, and a self-hosted Windows runner with WSL 2 runs
it once one exists. Run it before the feature branch that made WSL
distributions direct environments merges to `main`.

None of it can run on the hosted CI runners, which have no nested
virtualisation and so no WSL 2. Everything that can run without WSL already
runs on every commit, with a plain `sh` standing in for `wsl.exe`
(`src/server/wsl/*.test.ts`, `src/main/hosts/wsl-install.test.ts`).

Each step says what to do and, after **Expect:**, what you should see. Record
each result in the release notes of the release it gates: pass, or fail with
what you saw instead. Include the build and the output of `wsl --version`.

Commands marked **PowerShell** run in a Windows terminal. Commands marked
**distro** run in a shell inside the distribution (`wsl -d Ubuntu-24.04`).

## Set-up

1. Windows 11 with current updates. **PowerShell:** `wsl --version`.
   **Expect:** a WSL version line and a kernel version. If `wsl -l -v` shows
   VERSION 1 for the test distribution, convert it first.
2. **PowerShell:** `wsl --install -d Ubuntu-24.04`, then create the user.
   **distro:** install at least one agent CLI and sign it in (`claude`,
   `codex`). **Expect:** `claude --version` (or `codex --version`) prints a
   version.
3. **PowerShell:** `wsl --install -d Debian`, for the isolation checks.
4. Install the build under test with its installer, not a dev build.
   **Expect:** `%LOCALAPPDATA%\Programs\builddog\resources\wsl-server\server.cjs`
   and `build.json` exist.
   - To use a dev build instead, run `npm run build:server:wsl` first. If you
     skip it, a chat on the server fails with "this build shipped without the
     BuildDog server for WSL".
5. Know where the logs are.
   - Windows: `%APPDATA%\builddog\logs\diagnostics-YYYY-MM-DD.jsonl`.
     Search for `WSL server`.
   - **distro:** the server's own log,
     `~/.local/state/builddog/logs/data/server-YYYY-MM-DD.log`
     (`data-<id>/` for a nightly or a pinned profile, as for its data). A day's
     file stops at 10 MB and the next part begins (`server-YYYY-MM-DD.1.log`);
     fourteen days are kept.
   - **distro:** the server's data is in
     `~/.local/share/builddog/data/` (`data-<id>/` for a nightly
     or a pinned profile).
6. In the app, add a workspace inside the distribution:
   `\\wsl.localhost\Ubuntu-24.04\home\<you>\repo` (any git repository).

## A. An older build's data set aside, and a first chat

Before installing the build under test, run the last release with a WSL chat
or two in `\\wsl.localhost\Ubuntu-24.04\home\<you>\repo`, so the desktop's
data folder and the distribution's are both in an older format.

1. Install the build under test and start it.
   **Expect:** no notice in any window. **PowerShell:** a
   `%APPDATA%\<app>-set-aside-YYYY-MM-DD` folder beside the app's data folder
   holds `studio.sqlite` and BuildDog's other files; Chromium's (`Local State`,
   `Local Storage\`, `IndexedDB\`) and `run\` are still in the data folder.
   Windows' diagnostics log has a "Data folder set aside" line.
2. Open the distribution in the sidebar.
   **Expect:** **distro:** `ls ~/.local/share/builddog/` shows a
   `data-set-aside-YYYY-MM-DD` folder beside `data/`; `data/` holds `run/`,
   `tmp/` and a fresh `format.json` (`"format":11`). The server log has a "Data
   folder set aside" line. No older chat is listed: everything starts empty.
3. Quit and start the app again.
   **Expect:** no second set-aside folder on either side.
4. Start a new chat in the workspace and send a message.
   **Expect:** a reply. **distro:** `ps -ef | grep server.cjs` shows one
   server; `ps -ef | grep -E 'claude|codex'`: the agents run in the
   distribution, children of `server.cjs`. **PowerShell:** no `wsl.exe` per
   chat.
5. Answer an approval with "Always allow", then repeat the action.
   **Expect:** not asked again.
6. Schedule a message for a minute ahead in the chat.
   **Expect:** it is listed under the chat, and is sent when due.
7. Settings › Machines › WSL: Ubuntu-24.04: expand it.
   **Expect:** no "Chats run in" control. A "BuildDog server" row reads
   "Running, reached over loopback."
8. Start a new chat in the workspace and send a message.
   **Expect:** a reply; still exactly one server process.
9. In a chat, attach an image to a message, open a tool's details, revert a
   turn, and use "Edit from here" and "Fork from here".
   **Expect:** each works as it does for a chat on Windows.
10. Quit the app.
    **Expect:** within ten seconds, **distro:** `ps -ef | grep server.cjs`
    shows nothing. Start the app and send in the same chat.
    **Expect:** the chat resumes.
11. On the paired phone (or a paired desktop), open this desktop's chats.
    **Expect:** the distribution's chats are not listed: a WSL
    distribution is reached only from the desktop that runs it.

## B. Transports and the front door (spec V1, V3)

1. NAT mode, which is the default. Start a server chat.
   **Expect:** the BuildDog server row says "over loopback". Write down the
   time from sending to the first reply.
2. **distro:** `ss -ltnp | grep node`.
   **Expect:** the server's port is bound to `127.0.0.1` only. Never
   `0.0.0.0`, `*` or `[::]`.
3. Add `localhostForwarding=false` under `[wsl2]` in
   `%USERPROFILE%\.wslconfig`. **PowerShell:** `wsl --shutdown`. Send in a
   server chat.
   **Expect:** the chat works. The row says "Running, reached through the
   stdio bridge." with the reason loopback did not work.
4. Remove that line. Set `networkingMode=mirrored` under `[wsl2]`.
   **PowerShell:** `wsl --shutdown`. Send in a server chat.
   **Expect:** "over loopback" again. Repeat step 2 and get the same result.
   **PowerShell:** `Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq <port>`.
   **Expect:** only `127.0.0.1`, never `0.0.0.0` or a LAN address.
5. Check that the door refuses a stranger. With a server running, find its
   port (step 2). **PowerShell:**
   `$c = New-Object Net.Sockets.TcpClient('127.0.0.1', <port>); $s = $c.GetStream(); $w = New-Object IO.StreamWriter($s); $w.WriteLine('{"t":"hello"}'); $w.Flush(); Start-Sleep 1; $c.Close()`.
   **Expect:** in the distribution's server log, a line "Refused a connection
   on the loopback door". Chats keep working.
6. V3 is informational: what Windows reaches when a Windows process already
   holds the port. **PowerShell:** `python -m http.server 50123 --bind 127.0.0.1`.
   **distro:** `python3 -m http.server 50123 --bind 127.0.0.1`.
   **PowerShell:** `curl.exe http://127.0.0.1:50123/`. Write down which one
   answered. Either answer is safe, because the proof refuses a decoy
   (`front-door.test.ts`).
7. Set "How Windows reaches it" to "Always the bridge" and quit and restart
   the app. Send in a server chat.
   **Expect:** the row says "through the stdio bridge". Repeat step 2.
   **Expect:** no listening port for the server.

## C. Lifetime (spec V2, V9)

1. Turn Settings › Chats › Auto compact chats by default off, and leave the app
   idle, with no chat working, for ten minutes.
   **Expect:** **distro:** `ps -ef | grep server.cjs` shows nothing. The row
   says the server starts with the first chat.
   Then turn it on, and take a Claude chat there past 100,000 tokens of context.
   Leave it idle for an hour. **Expect:** `server.cjs` keeps running, and the
   chat shows a compaction divider about 55 minutes after its last reply (about
   4 minutes for an account whose prompt cache lives five minutes).
2. Start a long reply. Mid-reply, **PowerShell:** `wsl --shutdown`.
   **Expect:** the turn shows as interrupted, and the row says "WSL was shut
   down…". **PowerShell:** `wsl -l -v` still shows the distribution
   `Stopped` a minute later, because nothing restarted it. Send again.
   **Expect:** the VM starts, then the server, and the chat resumes.
3. Mid-reply, **distro:** `kill -9 <pid of server.cjs>`.
   **Expect:** the row says "stopped unexpectedly". Send within two seconds.
   **Expect:** told when it is tried again. Send a few seconds later.
   **Expect:** the server restarts and replies.
4. Sleep the PC mid-reply, wake it, and send again.
   **Expect:** a reply, from the same server or a restarted one.
5. V2 is informational. With the app quit, start a server by hand in the
   distribution, close the `wsl.exe` window that started it, and check
   whether the VM stays up (`wsl -l -v`). The design does not rely on it.

## D. Files, git and `C:\` (spec V4, V5)

1. Open New chat on a workspace in `C:\` bound to WSL: Ubuntu-24.04.
   **Expect:** a warning in the tray above the box: "This project is on the
   Windows file system. Open projects on the WSL file system for faster file
   operations.", with a "Run on This PC" button. The chat still starts.
   **distro:** `ps -ef | grep -E 'claude|codex'`.
   **Expect:** its working directory is under `/mnt/c/...`.
2. V4: in a repository of about 50,000 files, time `git status` and a
   mention search three ways: on ext4 through the server, on `/mnt/c`
   through the server, and natively on `C:\` on This PC.
   Write the three numbers down.
   Then run `git status` once from PowerShell in the `C:\` repository (so
   Git for Windows writes the index) and open the Git pane of its WSL
   workspace.
   **Expect:** the pane fills in about as fast as for a Windows workspace,
   not after tens of seconds (R89).
3. V5: with the Windows-side workspace open, run a server chat on `/mnt/c`
   for several turns.
   **Expect:** the chat list and the transcript stay intact, with no
   duplicated or missing turns.
4. Open New chat, pick a project inside the distribution
   (`\\wsl.localhost\Ubuntu-24.04\home\dev\repo`), and pick "This PC
   (Windows)" in the machine list.
   **Expect:** the machine can be picked, and the tray above the box warns
   "This project is on the WSL file system. Run it in WSL for faster file
   operations.", with a "Run in WSL: Ubuntu-24.04" button.
   Send a message.
   **PowerShell:** `Get-CimInstance Win32_Process -Filter "Name like 'claude%' or Name like 'node%'" | Select ProcessId, CommandLine`.
   **Expect:** the agent runs on Windows, and asked for its working
   directory it answers the `\\wsl.localhost\…` folder. The Git pane shows
   the repository's branch and changes, with no "dubious ownership" error,
   and `git config --global --get-all safe.directory` is unchanged. A
   terminal opened in the chat starts in the same folder.
5. In the same New chat, pick WSL: Ubuntu-24.04 again, then a second
   distribution if one is enabled.
   **Expect:** the second distribution is greyed out with "WSL: <name>
   cannot open a folder inside Ubuntu-24.04." With WSL: Ubuntu-24.04
   picked, choose Open a folder… for the project.
   **Expect:** the folder dialog opens at
   `\\wsl.localhost\Ubuntu-24.04\home\<you>\Documents`, or at
   `…\home\<you>` when there is no Documents folder (the distribution's own
   BuildDog says where).
6. **distro:** add `[automount]` and `root = /win/` to `/etc/wsl.conf`.
   **PowerShell:** `wsl --terminate Ubuntu-24.04`. Send in a `C:\`
   workspace's server chat.
   **Expect:** the agent runs under `/win/c/...`.
7. Change that section to `enabled = false` and terminate the distribution
   again. Send in the `C:\` workspace's server chat.
   **Expect:** the chat is refused with a message saying automount is off in
   `/etc/wsl.conf`. Remove the section afterwards.

## E. Agents, tools and sign-in (spec V7, V10)

1. In a server chat, ask the agent to list BuildDog's tools.
   **Expect:** the core's tools, plus `browser`. Ask it which
   agent CLIs it can launch and which workspaces it has.
   **Expect:** the CLIs and workspaces of the distribution's own BuildDog
   (`cli.runtime.list`, `workspace.list`), not the Windows desktop's.
2. Ask the agent to open a page in the browser pane.
   **Expect:** the Windows pane opens it.
3. Out of process (section G), ask the agent to open
   `/home/<you>/repo/README.md` in the editor, then `~/repo/README.md`.
   **Expect:** the first opens the file in the Windows editor. The second is
   refused with a message asking for the absolute path.
4. Install a CLI with nvm or into `~/.local/bin`, quit the app, start it,
   and use that CLI in a server chat.
   **Expect:** it is found. The login environment is read once, when the
   server starts.
5. V10: **distro:** sign each CLI out. Sign in again from a server chat.
   **Expect:** the sign-in works and the next message replies.
6. V7: behind a corporate VPN, or with `HTTPS_PROXY` set in `~/.profile`,
   send in a server chat.
   **Expect:** the chat reaches its provider.

## F. Isolation, versions and data (spec 8.6–8.11, V8)

1. Run a chat in Ubuntu-24.04 and one in Debian at once.
   **Expect:** two servers and two data directories. **distro (Debian):**
   kill its server. **Expect:** the Ubuntu chat keeps working.
2. On a spare distribution with a chat, **PowerShell:**
   `wsl --set-version <name> 1`, then send in that chat.
   **Expect:** refused with "Convert it with "wsl --set-version <name> 2""
   (decision R70: WSL 1 chats are no longer run one process each).
3. **PowerShell:** `wsl --unregister` a spare distribution with a chat, then
   send in that chat.
   **Expect:** a readable message saying the distribution is not installed,
   with no stray characters between the letters.
   Quit and start the app with that chat still in the sidebar (and again with
   the WSL 1 distribution of step 2).
   **Expect:** the chat says why. Windows' diagnostics log has one attempt
   for each at the start, and later ones only as the open chat retries, ever
   further apart; `wsl -l -v` never shows the WSL 1 distribution `Running`.
4. V8: **PowerShell:** `wsl --manage <distro> --set-default-user <other>`,
   then send in a server chat.
   **Expect:** the server runs as the new user, in that user's home, with its
   own data. Chats made as the old user stay in the old user's home.
5. Upgrade: with a server running, install the next build and send a
   message.
   **Expect:** `server-<new>/` appears beside the old tree. The old tree is
   pruned on a later install, once nothing runs from it. `data/` is
   untouched.
6. Run the installed build and a nightly side by side, and send in a WSL
   chat in each.
   **Expect:** two servers, one on `data/` and one on `data-<id>/`, and both
   reply.

## G. The desktop's server process

The desktop's BuildDog server always runs in a process of its own; every
section above runs there.

1. Open Settings › Agents › BuildDog server.
   **Expect:** "Running", with the server's process id and uptime.
2. End that process (Task Manager), with a WSL chat open.
   **Expect:** every window says it is reconnecting, then the chat carries
   on: the restarted server supervises the distribution's server again.
3. Open Settings › Machines.
   **Expect:** the "BuildDog server" row for each distribution.

## H. Files, Git and terminals of a WSL workspace

1. In a `\\wsl.localhost\…` workspace, open the Files pane, open and save a
   file, and open the Git pane: stage, commit, and look at a diff.
   **Expect:** each works; **distro:** the commit is there. (The panes ask
   the distribution's own BuildDog for a folder in its share.)
2. Do the same in a `C:\` workspace bound to the distribution.
   **Expect:** each works (this desktop reads the drive; its git runs in the
   distribution, decision R89).
3. Open a terminal in a WSL workspace, and start an agent in a terminal.
   **Expect:** a Linux shell in the workspace's folder; the agent's state
   (working, waiting) shows in the sidebar.
4. Close the window that holds a WSL chat and reopen it.
   **Expect:** the chat reconnects; in the distribution's server log, the
   closed window's connection ended.

## I. Defender (spec V11)

1. With real-time protection on, in a fresh distribution, time the first
   install and the first chat. The install is the Node
   download, then the server tree.
   **Expect:** both finish. Write the times down.

## J. WSL terminal agents, without the helper

The WSL helper is retired: each step below checks a job it did, now the
distribution's own BuildDog server's. Run every step that is listed.

1. Start an agent in a terminal of a WSL workspace and give it a task.
   **Expect:** the sidebar shows it working, then waiting, as on this PC.
   **distro:** `ls -l ~/.local/share/builddog/data*/agent-state.sock`
   (or the `agent-state-*.sock` under `$XDG_RUNTIME_DIR`): the socket is the
   server's, mode `srw-------`.
2. Leave that terminal open, with no chat, for more than ten minutes.
   **Expect:** **distro:** `pgrep -af server.cjs` still lists the server: a
   WSL terminal holds it up.
3. **distro:** `kill -9 <pid of server.cjs>` while the agent works.
   **Expect:** within half a minute the server runs again with no message
   sent, and the agent's next state change shows in the sidebar.
4. Close the terminal. Wait ten minutes with no chat.
   **Expect:** the server has stopped.
5. Start an agent in a WSL terminal and ask it to list BuildDog's tools, then
   to list the chats in this workspace.
   **Expect:** it lists them: its tools are the distribution's own BuildDog's
   (its chats, workspaces, CLIs, files and git), plus the browser,
   editor and tour this desktop offers that BuildDog. **distro:** read the
   agent's MCP config: its `BUILDDOG_USER_DATA_DIR` is the server's data
   directory (`~/.local/share/builddog/data*`), and no token is in
   it.
6. Ask that agent to open a page in the browser pane.
   **Expect:** the page opens in this desktop's browser pane.
7. Close that terminal, then in another terminal of the same distribution
   (not started as an agent) run the app's MCP bridge by hand with
   `BUILDDOG_USER_DATA_DIR` set to that data directory, and send it
   `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`.
   **Expect:** it answers, as any process of this user reaches the
   distribution's gateway, but it is no agent: a plain shell carries no
   launch token, and the closed terminal's token was revoked.
8. Start an agent in a WSL terminal. **distro:**
   `ls -l ~/.local/share/builddog/sessions/*/`.
   **Expect:** its startup script was there and deleted itself once read
   (the directory is `drwx------`; a host-context file, if any, is
   `-rw-------`).
9. In that agent, start `python3 -m http.server 8765`, then leave the
   terminal idle past the reaper's idle time.
   **Expect:** the terminal is not suspended (a listening port holds it).
   Stop the server and wait again: it is suspended.
10. Start an agent, then close its terminal tab.
    **Expect:** **distro:** `pgrep -af claude` (or the CLI used) no longer
    lists it within a few seconds.
11. Start an agent, then quit the app. **distro:** `pgrep -af claude`.
    **Expect:** nothing the terminal started is left running. Start the app
    again with a stray session left on purpose (`kill -9` the app instead of
    quitting): the first WSL launch after the restart ends it.
12. Turn on a BuildDog skill in Settings (for example the canvas one), then
    start a Claude agent in a WSL terminal. **distro:**
    `ls ~/.local/share/builddog/data/terminal-plugin/builddog/skills/`
    and `cat ~/.builddog/bin/current`.
    **Expect:** the copy holds that skill and its hooks name the server's own
    Node; the launcher's `payload=` names the server tree's `resources`; in the
    agent, the skill's command is offered and its status line shows. Turn the skill off
    and start another agent: the copy no longer holds it.
13. Open a WSL terminal workspace's Git pane, and in that distribution's
    terminal run `git -C <repo> commit --allow-empty -m probe`.
    **Expect:** the pane shows the new commit within a few seconds, with no
    reload. Stage one hunk from the pane: it is staged (`git diff --cached`).
14. With no WSL chat or terminal open, open Settings › Skills for a CLI on the
    WSL machine.
    **Expect:** it lists what that CLI has installed in the distribution (its
    `CLAUDE_CONFIG_DIR` or `CODEX_HOME` respected), and the distribution's
    BuildDog server was started to answer.
15. Quit the app, start it again, and repeat 13 and 14.
    **Expect:** the same.
16. In a WSL distribution's terminal, install or remove an agent CLI (for
    example `npm i -g @openai/codex`), then open the agent picker for a WSL
    workspace.
    **Expect:** within a few seconds it shows the change, with no Check again.
    **distro:** `ls ~/.local/share/builddog/` lists no
    `<version>/` folder holding `wsl-helper/` once the server was installed
    again, and `pgrep -af helper.mjs` lists nothing.
17. Settings › Agents › Check again, and the GitHub status of a WSL workspace.
    **Expect:** both answer for the distribution, with "Run BuildDog server in
    its own process" on and off.

## Throughput

1. Over loopback, and again over the bridge, send a 10 MiB image and open a
   tool detail of about 64 MiB.
   **Expect:** both arrive each way. Write down how long each took.
