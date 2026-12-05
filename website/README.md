# The BuildDog site

builddog.dev is plain HTML and CSS with a little inline JavaScript. It runs
on Cloudflare as the `builddog-site` Worker, and www.builddog.dev redirects to
it.

- `public/` holds the pages and images, served as static assets.
  - `index.html` is the homepage.
  - `tour.html` is served at `/tour`. It is the page that "See it work" opens.
  - `styles.css` holds what both pages share. `app-window.css` and
    `app-window.js` draw the hand-built app window that both pages show.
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
