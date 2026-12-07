# The BuildDog site

builddog.dev is plain HTML and CSS with a little inline JavaScript. It runs
on Cloudflare as the `builddog-site` Worker, and www.builddog.dev redirects to
it.

- `public/` holds the pages and images, served as static assets.
  - `index.html` is the homepage, and the site's only page. Its look puts
    black JetBrains Mono type on the brand's orange, over a plain cream page,
    with soft washes of lighter cream and hard black rules. `base.css` holds its reset and the type
    families.
  - Under the words stands a laptop on a desk, with the app's clone running
    on its screen. When the visitor scrolls the laptop into view, the view
    zooms in on the screen by itself, once. The zoom never follows the
    scroll, and the page never holds still for it. `mb-scene.js` and `mb-scene.css` draw the
    laptop, run the zoom and play five scenes in a loop: agents on several
    models, an HTML visual in a reply, a forwarded port from a container,
    a terminal, and an extension board that an agent drives. With reduced
    motion the words stand over a still of the zoomed-in screen.
  - The `app-clone*` files draw the clone of the app in its light theme:
    `app-clone.js` writes the window, the rail and the chat list, the scene
    files write what plays in it, and `app-clone-desktop.js` writes the
    dock. `app-clone-motion.js` is the clock that the scenes play by. A scene
    plays only while it is on screen and the page is in view.
    `app-clone-tokens.css` copies the app's light and dark tokens from
    `design-system/`, because the site can't load files from outside
    `public/`. When those tokens change, copy them here again.
  - `a2ui.js` and `a2ui.css` draw the extensions demo. A worker's A2UI
    messages stream into a code window, and the same panel builds itself in
    a desktop window, a browser tab and a phone. It is a drawing of the idea
    and does not run the real reader.
  - `feat.js` draws the small pictures beside each feature.
  - `desktop/dawn-wallpaper.jpg` is the laptop's wallpaper. It is rendered
    from `scripts/brand/dawn-mountains.js`.
  - `fonts/` holds Inter and JetBrains Mono, served from the site itself,
    with their licences.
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
