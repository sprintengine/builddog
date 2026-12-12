// The record of a run: results.json, for evaluations and agents to read, and
// index.html, a page to look through the pictures by group.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const escape = (text) =>
  String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

export function writeReport(outDir, run) {
  writeFileSync(join(outDir, 'results.json'), `${JSON.stringify(run, null, 2)}\n`)

  const groups = new Map()
  for (const screen of run.screens) {
    if (!groups.has(screen.group)) groups.set(screen.group, [])
    groups.get(screen.group).push(screen)
  }

  const shotList = (screen) =>
    screen.shots
      .map(
        (shot) =>
          `<figure><a href="${escape(shot.file)}"><img loading="lazy" src="${escape(shot.file)}" alt=""></a>` +
          `<figcaption>${escape(shot.size)} · ${escape(shot.theme)}</figcaption></figure>`,
      )
      .join('')

  const notes = (screen) => {
    const lines = []
    if (screen.skipped) lines.push(`<p class="muted">${escape(screen.skipped)}</p>`)
    for (const failure of screen.failures) lines.push(`<p class="bad">${escape(failure)}</p>`)
    for (const error of screen.errors) lines.push(`<p class="warn">${escape(error)}</p>`)
    return lines.join('')
  }

  const sections = [...groups]
    .map(
      ([group, screens]) =>
        `<h2>${escape(group)}</h2>` +
        screens
          .map(
            (screen) =>
              `<section id="${escape(screen.name)}"><h3>${escape(screen.name)}</h3>${notes(screen)}` +
              `<div class="shots">${shotList(screen)}</div></section>`,
          )
          .join(''),
    )
    .join('')

  const missing = run.uncovered
  const missingList = (items) => (items.length ? items.map((item) => escape(item)).join(', ') : 'none')
  const failed = run.screens.filter((screen) => screen.failures.length)
  const summary =
    `<p>${run.screens.length} screens, ${run.screens.reduce((sum, screen) => sum + screen.shots.length, 0)} pictures, ` +
    `${failed.length} with a step that failed. Started ${escape(run.startedAt)}.</p>` +
    (failed.length
      ? `<p class="bad">Failed: ${failed.map((screen) => `<a href="#${escape(screen.name)}">${escape(screen.name)}</a>`).join(', ')}</p>`
      : '') +
    `<details><summary>Not captured yet</summary>` +
    `<p>Settings sections: ${missingList(missing.settings)}</p>` +
    `<p>Setup steps: ${missingList(missing.setup)}</p>` +
    `<p>Pane kinds: ${missingList(missing.panes)}</p>` +
    `<p>Dialogs (${missing.dialogs.length}): ${missingList(missing.dialogs.map((entry) => entry.name))}</p>` +
    `</details>`

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>BuildDog screens</title>
<style>
  :root { color-scheme: light dark; font: 14px/1.5 system-ui, sans-serif; }
  body { margin: 24px; }
  h2 { margin-top: 40px; }
  h3 { margin: 24px 0 8px; font-size: 15px; }
  .shots { display: flex; flex-wrap: wrap; gap: 12px; }
  figure { margin: 0; width: 320px; }
  img { width: 100%; border: 1px solid #8884; border-radius: 6px; display: block; }
  figcaption { color: #888; font-size: 12px; }
  .bad { color: #d33; } .warn { color: #b80; } .muted { color: #888; }
  p { margin: 4px 0; }
</style>
</head>
<body>
<h1>BuildDog screens</h1>
${summary}
${sections}
</body>
</html>
`
  writeFileSync(join(outDir, 'index.html'), html)
}
