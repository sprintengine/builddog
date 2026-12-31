// @vitest-environment jsdom
//
// Settings › Git and issues opens on the page header every other tab draws,
// and its re-check sits in the page, on the band of the section that it checks,
// never beside the page's name (owner, 2026-12-17).
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

import { VersionControlSections } from './VersionControlSections'

// Markup alone has no window Studio to read a managed policy from.
vi.mock('../../studio/managedPolicy', () => ({ useManagedPolicy: () => null }))

function render(): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(<VersionControlSections githubToken={null} />)
  return host
}

test('the tab opens on the shared page header, which carries no controls', () => {
  const host = render()
  const headings = [...host.querySelectorAll('h3')]
  expect(headings[0].textContent).toBe('Git and issues')
  expect(headings.filter((heading) => heading.textContent === 'Git and issues')).toHaveLength(1)
  expect(headings[0].parentElement?.querySelector('button')).toBeNull()
})

test('the re-check sits on the first section band, beside what it checks', () => {
  const host = render()
  const sections = host.querySelectorAll('section')
  const first = host.querySelector(`#${sections[0].getAttribute('aria-labelledby')}`)
  expect(first?.textContent).toBe('Version control')
  expect(sections[0].querySelector('[aria-label="Check again"]')).not.toBeNull()
  expect(sections[1].querySelector('[aria-label="Check again"]')).toBeNull()
})

test('each section keeps a title of its own', () => {
  const host = render()
  const sections = host.querySelectorAll('section')
  const forge = host.querySelector(`#${sections[1].getAttribute('aria-labelledby')}`)
  expect(forge?.textContent).toContain('Source control providers')
})
