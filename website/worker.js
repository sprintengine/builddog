// The BuildDog site's only code. Every page and image is a static asset in
// public/. Every request reaches this Worker first. It redirects
// www.builddog.dev to builddog.dev and answers the download routes, and it
// hands anything else to the assets, which serve 404.html for what they lack.
//
//   /download                     the visitor's platform, from the latest stable release
//   /download/<platform>          mac-arm64, mac-x64, windows, linux or android
//   /download/nightly[/<platform>]  the same, from the newest nightly
//   /download/bark[/nightly][/<platform>]  the same for Bark, on mac-arm64, windows and linux
//   /downloads                    the list of every installer, a page in public/
//   /tour                         redirects to the homepage, which took its place
//
// Each download route 302s to the installer on GitHub. Both repos are public, so
// the bytes never pass through here. A visitor whose platform can't be told, or
// has no build, gets the list instead.

// How long a data centre trusts the version that it found, and how long it
// keeps it to fall back on when GitHub will not answer.
const FRESH_SECONDS = 600
const KEEP_SECONDS = 30 * 24 * 60 * 60

// The names that each project's release gives its installers.
const BUILDDOG = {
  repo: 'sprintengine/builddog',
  list: '/downloads',
  files: {
    'mac-arm64': (v) => `BuildDog-${v}-mac-arm64.dmg`,
    'mac-x64': (v) => `BuildDog-${v}-mac-x64.dmg`,
    windows: (v) => `BuildDog-${v}-win-x64.exe`,
    linux: (v) => `BuildDog-${v}-linux-x86_64.AppImage`,
  },
}

const BARK = {
  repo: 'sprintengine/bark',
  list: '/downloads#bark',
  files: {
    'mac-arm64': (v) => `Bark-${v}-macos-arm64.dmg`,
    windows: (v) => `bark-${v}-windows-x64-setup.exe`,
    linux: (v) => `bark-${v}-linux-x86_64.AppImage`,
  },
}

// The phone app is published on its own, at an address that never changes. This
// file there names the newest build.
const ANDROID_RELEASE = 'https://github.com/sprintengine/builddog/releases/download/mobile-android/'

// Null means that the platform can't be told, or that nothing is built for it.
// Safari never says which kind of Mac it runs on, so a Mac counts as Apple
// Silicon unless the browser says otherwise. Chrome and Edge do say, in the
// header that ASK_FOR_CHIP asks them for.
const ASK_FOR_CHIP = 'Sec-CH-UA-Arch'
function detectPlatform(headers) {
  const ua = (headers.get('User-Agent') || '').toLowerCase()
  if (/iphone|ipad|ipod|cros/.test(ua)) return null
  if (ua.includes('android')) return 'android'
  if (ua.includes('macintosh')) return (headers.get(ASK_FOR_CHIP) || '').includes('x86') ? 'mac-x64' : 'mac-arm64'
  if (ua.includes('windows nt')) return 'windows'
  if (ua.includes('linux')) return /aarch64|arm/.test(ua) ? null : 'linux'
  return null
}

// Reads the newest tag from GitHub's website, not from its API. The API allows
// 60 requests an hour from one address, and Workers share their addresses with
// other sites, so it often refuses.
async function readTag(repo, channel) {
  const releases = `https://github.com/${repo}/releases`
  if (channel === 'stable') {
    const res = await fetch(`${releases}/latest`, { redirect: 'manual' })
    return (res.headers.get('Location') || '').match(/\/releases\/tag\/(v[\w.-]+)$/)?.[1] ?? null
  }
  const res = await fetch(`${releases}.atom`)
  if (!res.ok) return null
  return (await res.text()).match(/\/releases\/tag\/(v[\w.]+-nightly[\w.]*)"/)?.[1] ?? null
}

async function readAndroidURL() {
  const res = await fetch(`${ANDROID_RELEASE}android-update.json`)
  if (!res.ok) return null
  const { url } = await res.json()
  return typeof url === 'string' && url.startsWith(ANDROID_RELEASE) ? url : null
}

// What `read` finds, remembered in this data centre. When GitHub does not
// answer, the last thing that it said still stands.
async function remembered(name, read, ctx) {
  const key = new Request(`https://builddog.dev/_found/${name}`)
  const hit = await caches.default.match(key)
  const last = hit ? await hit.json() : null
  if (last && Date.now() - last.at < FRESH_SECONDS * 1000) return last.value

  const value = await read().catch(() => null)
  if (!value) return last?.value ?? null
  ctx.waitUntil(
    caches.default.put(
      key,
      new Response(JSON.stringify({ value, at: Date.now() }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${KEEP_SECONDS}` },
      }),
    ),
  )
  return value
}

function redirect(url) {
  return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store' } })
}

async function download(parts, request, ctx) {
  let product = BUILDDOG
  if (parts[0] === 'bark') {
    product = BARK
    parts = parts.slice(1)
  }
  let channel = 'stable'
  if (parts[0] === 'nightly') {
    channel = 'nightly'
    parts = parts.slice(1)
  }
  const list = new URL(product === BUILDDOG && channel === 'nightly' ? '/downloads#nightly' : product.list, request.url)
  if (parts.length > 1) return redirect(list)

  const platform = parts[0] ?? detectPlatform(request.headers)
  // GitHub's own page is the last resort: the list would only lead back here.
  const releases = `https://github.com/${product.repo}/releases`
  if (platform === 'android' && product === BUILDDOG) {
    return redirect((await remembered('android', readAndroidURL, ctx)) ?? `${releases}/tag/mobile-android`)
  }
  if (!platform || !Object.hasOwn(product.files, platform)) return redirect(list)

  const tag = await remembered(`${product.repo}/${channel}`, () => readTag(product.repo, channel), ctx)
  if (!tag) return redirect(channel === 'stable' ? `${releases}/latest` : releases)
  return redirect(`${releases}/download/${tag}/${product.files[platform](tag.slice(1))}`)
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    // One address: www.builddog.dev redirects to builddog.dev.
    if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4)
      return Response.redirect(url.toString(), 301)
    }
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] === 'download') return download(parts.slice(1), request, ctx)
    // The tour page is gone. Everything that it showed is on the homepage now.
    if (parts[0] === 'tour' || parts[0] === 'tour.html') return Response.redirect(`${url.origin}/`, 301)
    const page = await env.ASSETS.fetch(request)
    if (!page.headers.get('Content-Type')?.startsWith('text/html')) return page
    const asking = new Response(page.body, page)
    asking.headers.set('Accept-CH', ASK_FOR_CHIP)
    return asking
  },
}
