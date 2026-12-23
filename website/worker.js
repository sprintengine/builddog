// The BuildDog site's only code. Every page and image is a static asset in
// public/. Every request reaches this Worker first. It redirects
// www.builddog.dev to builddog.dev and answers the download routes, and it
// hands anything else to the assets, which serve 404.html for what they lack.
//
//   /download                     the visitor's platform, from the latest stable release
//   /download/<platform>          mac-arm64, mac-x64, windows or linux
//   /download/nightly[/<platform>]  the same, from the newest nightly
//   /download/bark[/nightly][/<platform>]  the same for Bark, which has no mac-x64
//   /tour                         redirects to the homepage, which took its place
//
// Each one 302s to the installer on GitHub. Both repos are public, so the asset's
// browser_download_url works for everyone and the bytes never pass through here.
// Asset names carry the version (BuildDog-0.12.0-…-mac-arm64.dmg), so the
// installer is matched by its ending, not by name.

// Cached per data centre, so the 60-an-hour unauthenticated API limit is not hit.
const CACHE_SECONDS = 600

const BUILDDOG = {
  repo: 'sprintengine/builddog',
  platforms: {
    'mac-arm64': (n) => n.endsWith('.dmg') && n.includes('arm64'),
    'mac-x64': (n) => n.endsWith('.dmg') && (n.includes('x64') || n.includes('x86_64')),
    windows: (n) => n.endsWith('.exe'),
    linux: (n) => n.endsWith('.appimage'),
  },
}

// A Bark release also carries Bark Server, which has a .dmg of its own.
const BARK = {
  repo: 'sprintengine/bark',
  platforms: {
    'mac-arm64': (n) => n.startsWith('bark-') && !n.startsWith('bark-server-') && n.endsWith('arm64.dmg'),
    windows: (n) => n.startsWith('bark-') && n.endsWith('-setup.exe'),
    linux: (n) => n.startsWith('bark-') && n.endsWith('.appimage'),
  },
}

// Browsers do not say which Mac they run on (Safari on Apple Silicon still
// reports "Intel"), so a Mac gets the Apple Silicon build; the Intel one is a
// named link. Phones and anything unknown go to the release page.
function detectPlatform(userAgent) {
  const ua = (userAgent || '').toLowerCase()
  if (/iphone|ipad|android/.test(ua)) return null
  if (ua.includes('mac os x') || ua.includes('macintosh')) return 'mac-arm64'
  if (ua.includes('windows')) return 'windows'
  if (ua.includes('linux') || ua.includes('x11')) return 'linux'
  return null
}

async function githubJSON(repo, path, ctx) {
  const url = `https://api.github.com/repos/${repo}/${path}`
  const cache = caches.default
  const key = new Request(url)
  const hit = await cache.match(key)
  if (hit) return hit.json()

  const res = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      // GitHub answers 403 to a request with no User-Agent, and a Worker sends none.
      'User-Agent': 'builddog-site',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  })
  if (!res.ok) return null
  const body = await res.text()
  ctx.waitUntil(
    cache.put(
      key,
      new Response(body, {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${CACHE_SECONDS}` },
      }),
    ),
  )
  return JSON.parse(body)
}

async function findRelease(repo, channel, ctx) {
  if (channel === 'stable') return githubJSON(repo, 'releases/latest', ctx)
  const list = await githubJSON(repo, 'releases?per_page=20', ctx)
  if (!Array.isArray(list)) return null
  return list.find((r) => r.prerelease && !r.draft && r.tag_name.includes('-nightly')) ?? null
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
  const releases = `https://github.com/${product.repo}/releases`
  const fallback = channel === 'stable' ? `${releases}/latest` : releases
  if (parts.length > 1) return redirect(fallback)

  const platform = parts[0] ?? detectPlatform(request.headers.get('User-Agent'))
  if (!platform || !product.platforms[platform]) return redirect(fallback)

  let release = null
  try {
    release = await findRelease(product.repo, channel, ctx)
  } catch {
    release = null
  }
  if (!release) return redirect(fallback)

  const asset = (release.assets || []).find((a) => product.platforms[platform](a.name.toLowerCase()))
  return redirect(asset ? asset.browser_download_url : release.html_url)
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
    return env.ASSETS.fetch(request)
  },
}
