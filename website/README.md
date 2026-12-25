# The BuildDog site

builddog.dev is plain HTML, CSS and JavaScript, with no build step. It runs
on Cloudflare as the `builddog-site` Worker, and www.builddog.dev redirects to
it.

- `public/` holds the pages and images, served as static assets. The page is
  cream. Each painting is a card with soft round corners that stands a little
  in from the page's edges, and the quiet sections stand straight on the
  cream. All type is Inter. `base.css` holds the reset, and `site.css` holds
  what every page shares: the colours, the bar at the top, the buttons and the
  cards.
  - `index.html` is the homepage, and `home.css` styles its sections. From the
    top they are:
    - The hero (`bots.js` and `bots.css`). Six dog bots stand behind the cards
      of their routines, and a glass window above them plays what some of them
      do. A click on a dog plays its own scene. It is plain HTML and CSS, so
      the first view needs no WebGL.
    - "Build your own engineering environment" (`hero.js`). A BuildDog cube
      drops into a painted field, extensions snap on to it, and it becomes a
      dog that walks about. A click on a part swaps it for another.
    - "Now make your whole setup yours" (`extensions.js`). The app's window
      shows five extensions. Each one starts as the chat that asked for it, is
      approved, and then opens and plays. An icon in the window's own rail
      opens its page without the chat.
    - "Control your bots from your phone" (`phones.js` and `phones.css`). Three
      phones play one story: a bot needs the person, who takes control of its
      page and hands it back. The screens copy the phone app's own, in
      `mobile/src/features/residents`. When those change, change these too.
    - "Your remote machines feel local" (`terminals.js`): four terminals in the
      app's window.
    - The agents (`agents.js` and `agents.css`). Each one is a painted cube
      that can be thrown. Its mark is drawn on top, flat and unpainted, so that
      nobody's logo is altered.
    - The jigsaw (`jigsaw.js` and `jigsaw.css`). Its pieces can be knocked off,
      and they go home by themselves.
  - `dog-clips.js` moves the dog bots' faces, in the hero and on the phones.
    The faces themselves are in `index.html`, once each, and the phones copy
    them from there. Their shapes and colours come from
    `resources/brand/mascot/dog-parts.json`, and the clips from `dog.json`
    beside it. Both were copied by hand, so when the mascot changes there,
    change them here too.
  - `how.html` is "How it works": one painted field that stays put while four
    short passages scroll by (`how.js` and `how.css`).
  - `bark.html` is the page for Bark, the dictation app from the same makers,
    which lives in `sprintengine/bark`. `bark.css` styles it.
    - The hero (`bark-hero.js`). The Bark dog says a sentence, and each word
      flies from his mouth into a text box. `bark-dog.js` builds him from the
      parts in `dogkit.js`, as another breed of the same dog.
    - Bark's window (`bark-window.js` and `bark-window.css`), in its four
      themes. The microphone types a sentence, and a dictation opens from the
      list. On a phone the list slides in over the window. When Bark's own
      window changes, change this copy too.
    - `bark.js` runs the rest: the theme buttons, and the tabs that show a
      dictation before and after Bark tidies it.
    - `bark-mark.js` draws Bark's mark and wordmark, with a jaw that opens.
      `brand/bark-color.svg` is the same mark as a file.
  - `404.html` is the page for anything that isn't found.
  - `paint.js` draws a three.js scene as brush strokes over a painting, on
    every frame. The dog that is built from extensions, Bark's hero,
    the agents and "How it works" use it. It compiles its shaders in the
    background, so that the page stays quick to respond. It paints about 30 times a second, whatever the screen's own rate, so that
    scrolling stays smooth. The homepage loads it, and three.js with it, only
    when a painted scene comes near, so that the first view stays light.
    `dogkit.js` holds the dog and the extensions that fit on it.
  - Where the browser has no WebGL, or would run it without a graphics card,
    the paintings stand alone, the agents are flat tiles, and every word is
    still there. With reduced motion, each scene is a finished still.
  - `art/` holds the paintings, each in two sizes. A phone loads the small one.
    The hero's painting has a third, `shore-phone.webp`, which is the middle
    of the small one, because a narrow screen shows no more of it than that.
    The `-quiet` ones are faded copies for the sidebar of Bark's window.
  - `vendor/` holds three.js r180 with its licence, copied from the npm
    package. The import map in each page says where `three` is. It also holds
    rough.js 4.6.6, which draws the Canvas board and loads only when that
    example plays.
  - `window.js` and `window.css` draw the app's window, in BuildDog Dark and
    BuildDog Light, and `icons.js` holds the app's own icons. `window.js` also
    has the clock that the scenes play by. A scene plays only while it is on
    screen and the page is in view, and with reduced motion it goes straight to
    its end. The window is drawn at one size and scaled to its place. On a
    phone it has a layout of its own (`.slim`), with no chat list. When the
    app's themes change, change the colours at the top of `window.css` too.
  - `fonts/` holds Inter, JetBrains Mono for code, and Excalifont for the
    Canvas board, served from the site itself, with their licences. `fonts.css`
    loads the first two.
  - `brand/` holds the marks from the brand kit in `resources/brand/kit`,
    and Bark's mark.
- `worker.js` answers the download routes, and sends `/tour` to the homepage,
  which took that page's place. Every other request is served from the
  assets.

## Downloads

Every Download button, and the "Nightly build" link at the foot of the
homepage, goes to a route on this site. Each route sends the visitor straight
to an installer attached to a GitHub release of `sprintengine/builddog`, or of
`sprintengine/bark` for Bark.

| Route | Installer |
| --- | --- |
| `/download` | The visitor's platform from the latest stable release. An Android phone gets the phone app. A Mac gets the Apple Silicon build, unless the browser says that it has an Intel chip, which Chrome and Edge do and Safari doesn't. An iPhone, or a platform that the Worker can't tell, goes to `/downloads`. |
| `/download/<platform>` | One installer from the latest stable release. The platform is `mac-arm64`, `mac-x64`, `windows`, `linux` or `android`. |
| `/download/nightly` and `/download/nightly/<platform>` | The same, from the newest nightly. |
| `/download/bark`, with `/nightly` and `/<platform>` after it as above | The same for Bark. It has no `mac-x64` or `android` build. |
| `/downloads` | A page that lists every installer (`public/downloads.html`). |

Both repos are public, so these routes redirect to each asset's public URL. The
Worker reads the newest version from GitHub's website, because GitHub's API often
refuses a Worker. Each data centre checks again after ten minutes, and keeps the
last version that it found in case GitHub doesn't answer. The installers' names
are written out in `worker.js`, so change them there when a release renames one.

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
same check on every pull request that changes `website/`. The machine that runs
it has no graphics card, so there the pages show their paintings without the
live scenes. Only a run on your own computer measures the scenes.

A push deploys nothing.
