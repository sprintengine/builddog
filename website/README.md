# The BuildDog site

builddog.dev is plain HTML and CSS with a little inline JavaScript. It runs
on Cloudflare as the `builddog-site` Worker, and www.builddog.dev redirects to
it.

- `public/` holds the pages and images, served as static assets.
  - `index.html` is the homepage, and the site's only page. Its sections
    take turns on four grounds, so that no two neighbours share one: the
    orange hero with the headline, the laptop on cream with fine diagonal
    lines, the agents on charcoal, the architecture on cream again, and the
    orange close. The page uses one type family, Inter. `base.css` holds its
    reset.
  - Under the hero, the laptop stands in its own section, with the app's
    clone running full screen on it. `mb-scene.js` and `mb-scene.css` draw
    the laptop and play its scenes in a loop: agents on several models, an
    HTML visual in a reply, a forwarded port from a container, a terminal,
    and an extension board that an agent drives. As a scene plays, a white
    card points at the thing that matters. After the chart scene, a phone
    comes up in front of the laptop with the same chat on it. With reduced
    motion the laptop shows a still of the first scene.
  - The `app-clone*` files draw the clone of the app, which wears the
    brand's BuildDog Dark theme on the laptop, with the fine diagonal lines
    that the theme draws over the rail and the chat list. The phone wears
    Tokyo Night. `app-clone.js` writes the window, the rail and
    the chat list, and the scene files write what plays in it.
    `app-clone-motion.js` is the clock that the scenes play by. A scene plays
    only while it is on screen and the page is in view.
    `app-clone-tokens.css` copies the app's light and dark tokens from
    `design-system/`, because the site can't load files from outside
    `public/`. When those tokens change, copy them here again.
  - `agents.js` and `agents.css` draw the agents section. Each harness's mark
    is extruded into a solid object that floats, tilts toward the pointer and
    can be thrown.
  - `arch.js` and `arch.css` draw the architecture as a 2D animation in six
    steps. First the network grows: the servers, the clients, and the SSH and
    Tailscale links between them. Then one server opens to show an
    extension's code and the A2UI messages that it sends. The Mac app, the
    Windows app, a phone and a browser each draw the same board, and a card
    that is moved on the phone moves on all of them. The code and the
    messages follow the extension SDK and the surface reader, shortened. It
    is a drawing of the idea and does not run the real reader.
  - `fonts/` holds Inter, and JetBrains Mono for code, served from the site
    itself, with their licences.
  - `404.html` is the page for anything that isn't found, in the homepage's
    look.
  - `brand/` holds the brand kit's SVGs.
- `worker.js` answers the download routes, and sends `/tour` to the homepage,
  which took that page's place. Every other request is served from the
  assets.

## Downloads

Every Download button links to a route on this site. Each route sends the
visitor straight to an installer attached to a GitHub release of
`sprintengine/builddog`.

| Route | Installer |
| --- | --- |
| `/download` | The visitor's platform from the latest stable release. A Mac gets the Apple Silicon build. A phone, or a platform the Worker can't tell, goes to the release page. |
| `/download/<platform>` | One installer from the latest stable release. The platform is `mac-arm64`, `mac-x64`, `windows` or `linux`. |
| `/download/nightly` and `/download/nightly/<platform>` | The same, from the newest nightly. |

The repo is public, so these routes redirect to each asset's public URL. The
GitHub API lookup is cached for ten minutes in each data centre.

## Running and deploying

The site is its own package, as mobile/ is: it has its own lockfile, and the
app's install, lint and build leave it alone. Run these commands from this
folder:

```sh
npm ci
npm run dev       # the site on localhost, with the download routes
npm run deploy    # publish to builddog.dev (needs `npx wrangler login` once)
```

A push deploys nothing.
