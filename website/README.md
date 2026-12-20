# The BuildDog site

builddog.dev is plain HTML and CSS with a little inline JavaScript. It runs
on Cloudflare as the `builddog-site` Worker, and www.builddog.dev redirects to
it.

- `public/` holds the pages and images, served as static assets.
  - `index.html` is the homepage, and the site's only page. The page is
    white, and each section is a card with soft round corners that stands a
    little in from the page's edges, with white between the cards. The nav
    is on the white, above the first card. The cards take turns on three
    grounds, so that no two neighbours share one: the orange hero with the
    headline and the app's window, the agents on charcoal, the architecture on
    cream with fine diagonal lines, and the orange close. The page uses one
    type family, Inter. `base.css` holds its reset.
  - In the hero's card, the app's window stands under the words, drawn
    large enough to read: the rail, the chat list and one wide chat.
    `mb-scene.js` and `mb-scene.css` draw it and play three scenes in a
    loop. First an agent answers a question about performance with a
    surface of BuildDog's components: tiles, a bar chart, a table that
    sorts, and buttons. Then two terminals run on a server that BuildDog
    reaches over SSH. Last, an agent fills a board extension from the chat,
    the board opens full screen from its glyph on the rail, and a phone
    comes up in front of the window with the same board on it. As a scene
    plays, a white card points at the thing that matters. On a phone the
    view crops the window to the chat column. With reduced motion the
    window shows a still of the first scene.
  - The `app-clone*` files draw the clone of the app, which wears the
    brand's BuildDog Dark theme in the window, with the fine diagonal lines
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
  - `arch.js` and `arch.css` draw the section "How it works". It is
    a 2.5D drawing in SVG of the devices on a floor, and it plays in five
    beats. First a server runs agents on the Mac Studio and a Linux server,
    and a MacBook Pro, Chrome and an Android phone connect to it. Then a
    Docker container and a Cloudflare container each get a server of their
    own. Then pairing: one machine learns of all the other servers, and each
    client connects straight to each one. Then the seat: what an agent shows
    comes to the front on the device where you sit, and an agent acts on that
    device through the BuildDog MCP. The finale is extensions, which plug
    into the BuildDog MCP on the server while their screens open full screen
    on every client, beside the rail. In each beat BuildDog says what is
    happening in a white bubble that points at the thing that it is about.
    Each bubble says what you get first, in a sentence or two, and the
    detail of how it works is left to the docs. Dots under the drawing show
    the beat that is playing, and a dot can be clicked to jump to its beat.
    A pause button beside the dots stops the drawing and starts it again.
    The drawing also pauses while the mouse is over it, and it plays only while
    it is on screen and the page is in view. At phone width it uses a tall
    layout. With reduced motion it shows the finished finale as a still,
    with nothing in it dimmed, and every sentence that the bubbles say
    stands under it on white cards in two columns. The same list is always
    there for a screen reader. The section's ground is cream, so
    the drawing has only a light look.
  - `fonts/` holds Inter, and JetBrains Mono for code, served from the site
    itself, with their licences.
  - `404.html` is the page for anything that isn't found, in the homepage's
    look: an orange card on the white page.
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
npm run perf      # Lighthouse on every page, three runs each
npm run deploy    # publish to builddog.dev (needs `npx wrangler login` once)
```

Run `npm run perf` before you ship a change to the site, and compare it with
the same command on `main`. It serves `public/` itself and checks each page on
Lighthouse's phone profile. A layout shift or blocking time over the limits in
`lighthouserc.js` fails it, and a lower score only warns. The reports are
written to `.lighthouseci/reports`. The Website performance workflow runs the
same check on every pull request that changes `website/`.

A push deploys nothing.
