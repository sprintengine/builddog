# The true upgrade test

An older build's data folder, taken up by this branch's build in the Docker harness, on a kept
volume (`up --keep-data`, `../README.md`), then handed back to the older build. It is run by hand
when a change adds a data format; nothing here runs in CI.

| File               | What it is                                                                                                                                                                                                                                                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `owner-profile.ts` | writes a format-5 data folder shaped like a long-used profile: 407 local chats and 16 opened from paired desktops, all with session ids, 10 settled; 7 on a paired desktop whose route has no environment id yet; 5 records of one paired chat; two windows, the second detached, each with an active chat that is not its first |
| `inspect.mjs`      | what a running desktop holds, as JSON: `format.json`, the kept database copy, the database (records, registry, views), each window's registry snapshot and environment list, what each window shows, and the processes (a terminal agent's command line)                                                                         |
| `check.mjs`        | `views <before> <after>`: the format-9 checks; `same <a> <b>`: the database is the same in both (a second start, a rollback)                                                                                                                                                                                                     |

## Running it

With `npm ci` done, the older build's images as `latest`, and this checkout built as
`STUDIO_DOCKER_TAG=<tag>` (`node tests/docker/studio-docker.mjs build`):

```sh
# 1. The folder, put in the volume as the app's user.
npx esbuild tests/docker/upgrade/owner-profile.ts --bundle --platform=node --format=cjs \
  --packages=external --outfile=node_modules/.cache/sprintengine/owner-profile.cjs
node node_modules/.cache/sprintengine/owner-profile.cjs "$WORK/seed"
docker volume create --label studio-harness.data=upg upg-desk-a
docker run --rm -u tester -v upg-desk-a:/data -v "$WORK/seed:/seed:ro" --entrypoint sh \
  sprintengine-studio-desktop:latest -c 'mkdir -p /data/profile && cp -R /seed/. /data/profile/'

# 2. The older build takes it to its own format; record what it shows.
node tests/docker/studio-docker.mjs up single --name before --keep-data upg
node tests/docker/upgrade/inspect.mjs before "$WORK/before.json"
node tests/docker/studio-docker.mjs down before

# 3. This build converts it; check, start again, check nothing changed.
STUDIO_DOCKER_TAG=<tag> node tests/docker/studio-docker.mjs up single --name after --keep-data upg
node tests/docker/upgrade/inspect.mjs after "$WORK/after-1.json"
node tests/docker/upgrade/check.mjs views "$WORK/before.json" "$WORK/after-1.json"
docker restart after-desk-a   # wait for its window, then:
node tests/docker/upgrade/inspect.mjs after "$WORK/after-2.json"
node tests/docker/upgrade/check.mjs same "$WORK/after-1.json" "$WORK/after-2.json"
node tests/docker/studio-docker.mjs down after

# 4. The older build refuses the newer format (its window says so); go back as
#    docs/data-folder.md says, and it starts as it was. The folder went from
#    format 5 to 9 in one start, so the copy kept is the one from before
#    format 6, and format.json goes back to 5.
node tests/docker/studio-docker.mjs up single --name refuse --keep-data upg
node tests/docker/studio-docker.mjs down refuse
docker run --rm -u tester -v upg-desk-a:/data --entrypoint sh sprintengine-studio-desktop:latest -c '
  cd /data/profile && mkdir -p /data/moved-aside &&
  mv studio.sqlite studio.sqlite-wal studio.sqlite-shm /data/moved-aside/ 2>/dev/null;
  cp database-copies/studio-before-format-6.sqlite studio.sqlite && chmod 600 studio.sqlite &&
  printf "{\"format\":5,\"writtenBy\":\"rollback\"}\n" > format.json'
node tests/docker/studio-docker.mjs up single --name rollback --keep-data upg
node tests/docker/upgrade/inspect.mjs rollback "$WORK/rollback.json"
node tests/docker/upgrade/check.mjs same "$WORK/before.json" "$WORK/rollback.json"
node tests/docker/studio-docker.mjs down rollback --drop-data
```

`$WORK` is a folder outside the checkout. The window checks compare what each window shows; a
chat whose records were merged (design rule: the view goes to the window focused last) leaves the
other window, which then shows its first chat.

To see a terminal chat resume with its session id, the chats' folders and a `claude` must exist in
the container (they are not data, so each `up` needs them again): create `/Users/dev/projects/site`,
`api` and `notes` owned by `tester`, put a script on the `PATH` (`/usr/local/bin/claude`) that prints
its arguments and keeps running in a loop (not `exec`, so `ps` shows its command line), then
`docker restart` the container. The active chat's terminal then runs
`claude … --resume <its session id>`, which `inspect.mjs` lists under `processes`.
