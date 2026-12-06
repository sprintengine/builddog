# The BuildDog site

builddog.dev is plain HTML and CSS with a little inline JavaScript. It runs
on Cloudflare as the `builddog-site` Worker, and www.builddog.dev redirects to
it.

- `public/` holds the pages and images, served as static assets.
  - `index.html` is the homepage.
  - `tour.html` is served at `/tour`. It is the page that "See it work" opens.
  - `styles.css` holds what both pages share. `app-window.css` and
    `app-window.js` draw the hand-built app window in the tour's focus
    section.
  - The `app-clone*` files draw the homepage's clone of the app, in the app's
    light theme, on a small desktop. The window is drawn at the app's own
    size and runs off the card's right edge, and only on phone-sized screens
    is it drawn smaller. It plays a chat and then a terminal, with the dev
    server's tests in a second window in front. The page grows with the
    screen up to 2400px, so a bigger screen shows more of the window. Where
    the card has room beside the chat, a phone in the app's dark theme
    mirrors each scene. `app-clone.js` writes the
    window, the scene files write what plays in it, `app-clone-desktop.js`
    writes the dock, and `app-clone-play.js` places everything on the card
    and runs the loop. `app-clone-motion.js` is the clock that both this
    scene and the tour's play by. A scene plays only while its card is on
    screen and the page is in view, and it shows its finished still with
    reduced motion. The CSS is split the same way.
    `app-clone-tokens.css` copies the app's light and dark tokens from
    `design-system/`, because the site can't load files from outside
    `public/`. When those tokens change, copy them here again.
  - `desktop/dawn-wallpaper.jpg` is the desktop's wallpaper. It is rendered
    from `scripts/brand/dawn-mountains.js` at the card's shape.
  - `tour-review.js` and `tour-review.css` draw the tour's extension scene:
    the same window, with a made-up review extension open beside a chat. It
    reuses the clone's tokens, styles, icons, rail and composer.
  - `fonts/` holds Inter and JetBrains Mono, served from the site itself,
    with their licences.
  - `404.html` is the page for anything that isn't found.
  - `brand/` holds the brand kit's SVGs.
- `worker.js` answers the download routes. Every other request is served from
  the assets.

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
