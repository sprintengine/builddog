import { containerImage, imageTag, withServerLayer, type ContainerImage, type ImageServer } from './container-image'

// The image of the container that the long-lived agents share
// (docs/design/long-lived-agents.md, "The container"): a chat container's
// image without its server, then what Chrome needs, `agent-browser` and Chrome
// for Testing, and BuildDog's server last. It starts with the chat image's own
// lines, so Docker builds those once for both, and an app update rebuilds only
// the server's layers here too.
//
// It is built at the place and never published or pulled, since Chrome is not
// BuildDog's to redistribute.

/** Where Chrome is in the image, which tells the server in it by `BUILDDOG_RESIDENTS_CHROME`. */
export const RESIDENTS_CHROME = '/opt/chrome/chrome'
/** Where `agent-browser` is unpacked, with the guides that it reads from beside its program. */
const AGENT_BROWSER_ROOT = '/opt/agent-browser'

/**
 * Chrome for Testing: one version, whose archive for each architecture is
 * checked against the SHA-256 that this build pins. Google publishes no digest
 * for it, so these were worked out from the archives when the version was chosen.
 */
const CHROME = {
  version: '159.0.8154.112',
  amd64: { platform: 'linux64', sha256: '6b10f4a9d82f26bff4c2ad4884f3ff955245de7cd8c9ec0745eee485fdd2f4eb' },
  arm64: { platform: 'linux-arm64', sha256: 'e843c235a8544e90d5db31d8113d49b3cffc40e57e3701280791a455c2994b5d' },
}

/**
 * `agent-browser`: its package, which holds its guides, and its program for
 * each architecture, which npm publishes as packages of their own. The program
 * runs without Node once it is where the package's own installer puts it.
 */
const AGENT_BROWSER = {
  version: '0.45.1',
  sha256: 'a53242fcac9709ea795726da14d622a2dcdd11a7aa7c82749ce16511ce430526',
  amd64: { platform: 'x64', sha256: '1ef2edd9df1c5522ccc9b2d68ce3469e17815205025ca41929aee6291a74f7a6' },
  arm64: { platform: 'arm64', sha256: '1d3443581d2c1e6d8e25841235c8c32c22e4a6beb14be83df0400f4148e100a0' },
}

/** The libraries that Chrome's own list of what it depends on names, for the base image's Debian. */
const CHROME_LIBRARIES =
  'libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 libdbus-1-3 libdrm2 libexpat1 libgbm1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 libpango-1.0-0 libudev1 libvulkan1 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2'
/**
 * Fonts for the pages that a person watches: Latin, Chinese, Japanese and
 * Korean, emoji, and the other scripts, such as Arabic, Hebrew, Hindi and Thai.
 */
const FONTS = 'fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji'

/** The image that the agents' container gets, with BuildDog's server as its last layers when there is one. */
export function residentsImage(server?: ImageServer | null): ContainerImage {
  const base = containerImage()
  // not-copy-block: The Dockerfile is read by Docker and its digest names the image, so its lines are not words that the app shows.
  const browser = [
    '# What Chrome needs, with fonts for the pages that a person watches.',
    'USER root',
    'RUN apt-get -o Acquire::Retries=3 update \\',
    ' && apt-get -o Acquire::Retries=3 install -y --no-install-recommends \\',
    `      unzip ${CHROME_LIBRARIES} \\`,
    `      ${FONTS} \\`,
    ' && rm -rf /var/lib/apt/lists/*',
    '',
    '# Chrome for Testing, checked against the digest that BuildDog pins.',
    'RUN arch="$(dpkg --print-architecture)" \\',
    ` && case "$arch" in amd64) on=${CHROME.amd64.platform}; sum=${CHROME.amd64.sha256} ;; arm64) on=${CHROME.arm64.platform}; sum=${CHROME.arm64.sha256} ;; *) echo "No Chrome for $arch" >&2; exit 1 ;; esac \\`,
    ` && curl -fsSL --retry 3 -o /tmp/chrome.zip "https://storage.googleapis.com/chrome-for-testing-public/${CHROME.version}/$on/chrome-$on.zip" \\`,
    ' && echo "$sum  /tmp/chrome.zip" | sha256sum -c - \\',
    ' && unzip -q /tmp/chrome.zip -d /tmp && mv "/tmp/chrome-$on" /opt/chrome && rm /tmp/chrome.zip \\',
    ` && ${RESIDENTS_CHROME} --version`,
    `ENV BUILDDOG_RESIDENTS_CHROME=${RESIDENTS_CHROME}`,
    '',
    '# The real agent-browser. The server puts its own command of that name earlier on the PATH of an',
    '# agent, in the home, and that one runs this one.',
    'RUN arch="$(dpkg --print-architecture)" \\',
    ` && case "$arch" in amd64) on=${AGENT_BROWSER.amd64.platform}; sum=${AGENT_BROWSER.amd64.sha256} ;; arm64) on=${AGENT_BROWSER.arm64.platform}; sum=${AGENT_BROWSER.arm64.sha256} ;; *) echo "No agent-browser for $arch" >&2; exit 1 ;; esac \\`,
    ` && curl -fsSL --retry 3 -o /tmp/ab.tgz "https://registry.npmjs.org/agent-browser/-/agent-browser-${AGENT_BROWSER.version}.tgz" \\`,
    ` && curl -fsSL --retry 3 -o /tmp/cli.tgz "https://registry.npmjs.org/@agent-browser/cli-linux-$on-gnu/-/cli-linux-$on-gnu-${AGENT_BROWSER.version}.tgz" \\`,
    ` && printf '%s\\n' "${AGENT_BROWSER.sha256}  /tmp/ab.tgz" "$sum  /tmp/cli.tgz" | sha256sum -c - \\`,
    ` && mkdir -p ${AGENT_BROWSER_ROOT} /tmp/cli \\`,
    ` && tar --no-same-owner --strip-components=1 -xzf /tmp/ab.tgz -C ${AGENT_BROWSER_ROOT} \\`,
    ' && tar --no-same-owner --strip-components=1 -xzf /tmp/cli.tgz -C /tmp/cli \\',
    ` && install -m 755 /tmp/cli/bin/agent-browser "${AGENT_BROWSER_ROOT}/bin/agent-browser-linux-$on" \\`,
    ` && ln -s "${AGENT_BROWSER_ROOT}/bin/agent-browser-linux-$on" /usr/local/bin/agent-browser \\`,
    ' && rm -rf /tmp/ab.tgz /tmp/cli.tgz /tmp/cli \\',
    ' && agent-browser --version',
    'USER node',
    '',
  ].join('\n')
  const dockerfile = `${base.dockerfile.replace(/\n*$/u, '\n')}\n${browser}`
  const image: ContainerImage = { ...base, dockerfile, tag: imageTag(dockerfile) }
  return server ? withServerLayer(image, server) : image
}
