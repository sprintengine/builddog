# SSH machines: the manual checklist

What the automated suites cannot show about BuildDog on an SSH machine (phase
8, `docs/design/studio-server/phase-8-ssh-remotes.md`), checked by hand
before a release that changes it. The dockerized `sshd` suites
(`STUDIO_TEST_DOCKER=1`, the `SSH machines` CI job) cover a Linux machine from
a macOS or Linux desktop. This list covers the rest: a Windows desktop, a
macOS machine, a jump host, and the app itself, end to end.

Use a machine you are allowed to install software on in your own home. The
examples call it `build-box`, with a user `dev`.

## 1. Add and connect (any desktop)

1. Settings › Machines › Add an SSH machine, at the foot of the list. Type `b`
   in the dialog's field.
   Expect: `build-box` (an alias in your `~/.ssh/config`) listed under the
   field, with the route it resolves to, `dev@<host>:<port>`, beside it.
2. Pick it and press Add machine. Expect: the dialog closes, a toast says that
   it was added and is connecting, and it joins the Machines list with that
   route under its name. A host that `ssh -G` cannot read keeps the dialog
   open with the reason in it.
   Expect, on a first connection: "New machine: build-box" with the key type
   and the SHA-256 fingerprint. Cancel is focused, not Trust.
3. Check the fingerprint against the machine (`ssh-keygen -lf
   /etc/ssh/ssh_host_ed25519_key.pub` there), then Trust and connect.
   Expect: your passphrase asked once if your key has one and is not in
   ssh-agent; "Installing the BuildDog server…" (its Diagnostics name the
   version and the size);
   "Starting the BuildDog server on build-box…"; then "Connected".
4. On build-box: `ls -la ~/.local/share/builddog/data/run`.
   Expect: the directory `drwx------`, `owner-token` and `server.json`
   `-rw-------`. `ps -ef | grep -c "$(cat .../owner-token)"` finds only the
   grep itself. `ss -ltn` lists nothing new.

## 2. A chat there

1. New chat › the machine menu › build-box, which slides to the folders on
   it. Pick one of its projects, or type the folder's full path on build-box
   in the field at the top and press Enter; the agent
   menu lists only the CLIs installed there. Send a message.
   Expect: the chat runs, and the sidebar files it under that folder with the
   machine's name.
2. Close the laptop's lid for a minute mid-turn, then open it.
   Expect: "Reconnecting to build-box — last reached …" in Settings, then
   "Connected"; the turn finished on build-box while the lid was closed.
3. With the key not in ssh-agent: let the connection drop (turn Wi-Fi off and
   on). Expect: "build-box needs you to sign in." and no dialog until you click
   Connect.
4. Mid-turn, kill the server on build-box: `kill -9 <pid>`, with the pid from
   `~/.local/share/builddog/data/run/server.json`.
   Expect: within a few seconds the machine leaves "Connected" ("Reconnecting
   to build-box…"), the server is started again without a dialog (the key in
   ssh-agent), and the chat shows its whole history and takes a new message.
5. Hang the server on build-box instead: `kill -STOP <pid>`, the same pid.
   Expect: within half a minute Settings › Machines says "The BuildDog server on
   build-box is running but not answering. Stop it there, or restart build-box.
   BuildDog keeps trying." BuildDog does not start a second server beside it. Then
   `kill -CONT <pid>`: the machine reads "Connected" again, on the same server.
6. Ask the agent in that chat which agent CLIs it can launch, and which
   branches its project has.
   Expect: the CLIs installed on build-box and the branches of the checkout
   there (`cli.runtime.list`, `workspace.checkout` from build-box's own
   BuildDog), not this computer's.

## 3. The pane

1. Ask the agent on build-box to start a dev server on `127.0.0.1:5173` there
   and open it in the browser.
   Expect: the page from build-box in your pane, not anything this computer
   serves on 5173. Hot reload works when a file there changes.
2. Settings › Machines › build-box › Browser tabs' network: "Only its
   localhost". Open an outside site in that workspace's pane.
   Expect: it loads from this computer's network.
3. On this computer, while a build-box tab is open: `lsof -nP -iTCP -sTCP:LISTEN
   | grep 127.0.0.1` shows the forward's port; `curl -x http://127.0.0.1:<port>
   http://localhost:5173/` answers `407`. Close the tab: the port is gone a few
   seconds later.

## 4. Terminals

1. In a chat on build-box, open the pane's Terminal.
   Expect: a shell on build-box, in the chat's folder there (`pwd`, `hostname`).
   Type `echo $((6*7))`: it prints 42. Resize the pane: `tput cols` follows it.
2. Press Cmd+J from the composer, then again from the terminal.
   Expect: the terminal takes the keyboard, then the composer has it back.
3. Switch to another chat for a minute while the terminal runs `ping -i 1 localhost`, then come back.
   Expect: the chat's row shows its shell meanwhile, and the terminal catches up at once, with no line missing.
4. On build-box: `ls ~/.local/share/builddog/server-*/node_modules/node-pty/prebuilds/`.
   Expect: one folder, the machine's own (`linux-x64`, `linux-arm64`, `darwin-x64` or `darwin-arm64`).
5. A Linux machine with a glibc older than 2.34 (Debian 11, Ubuntu 20.04).
   Expect: it connects and its chats run. Settings › Machines › build-box says "Terminals can't open on build-box:
   its glibc is 2.31, and they need 2.34 or later." Its Terminal says that the server's terminal module did not
   load.

## 5. A Windows desktop (no automated coverage yet)

1. `where ssh` lists `C:\Windows\System32\OpenSSH\ssh.exe` first; Settings ›
   Machines › build-box › More › Diagnostics names that one, even with Git for
   Windows' `ssh.exe` earlier on `PATH`.
2. The first connection's host-key dialog appears (the askpass `.cmd` shim
   runs), and the key lands in `%USERPROFILE%\.ssh\known_hosts`.
3. A key with a passphrase, with the Windows `ssh-agent` service off (the
   default): the passphrase dialog appears.

## 6. A macOS machine

1. Add a Mac you can SSH into. Expect: "Connected", and Settings notes that a
   CLI keeping its sign-in in the keychain cannot read it over SSH.
2. On that Mac: `ps -axo command | grep server.cjs` shows the server running
   from `~/.local/share/builddog/server-<version>/`.
3. Open a chat's Terminal there. Expect: a shell on that Mac. The terminal
   module's helper runs from `server-<version>/node_modules/node-pty/`.

## 7. Upgrades and other versions

1. With a server of this version running, connect from a newer build.
   Expect: "Updating the BuildDog server on build-box from X to Y…", then
   "Connected"; a chat that was working there finished first (a minute at
   most).
2. Connect again from the older build. Expect: "build-box runs BuildDog server
   Y; this app is X. Update this app to use it." The server is not touched.
3. From build-box's More menu, Stop the server, then Forget. Expect: the server gone from `ps`
   there; the machine gone from Settings; its chats still on build-box.
