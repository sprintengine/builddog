import { expect, test } from 'vitest'

import { webSearchLinks } from './webSearchLinks'

const page = (title: string, url: string) => ({ title, url })

test('a search’s pages are read from the line that carries them, without the words meant for the agent', () => {
  const pages = [
    page('Permissions', 'https://example.com/docs'),
    page('', 'https://example.org/'),
    page('Again', 'https://example.com/docs'),
    page('Not a page', 'javascript:alert(1)'),
  ]
  const output = `Web search results for query: "how do permissions work"\n\nLinks: ${JSON.stringify(pages)}\n\nThey are asked for.\n\n\nREMINDER: You MUST include the sources above in your response to the user using markdown hyperlinks.`
  expect(webSearchLinks(output)).toEqual({
    links: [page('Permissions', 'https://example.com/docs'), page('https://example.org/', 'https://example.org/')],
    text: 'They are asked for.',
  })
})

test('an output without its pages, or cut in the middle of them, is not read as a search', () => {
  expect(webSearchLinks('The page says hello.')).toBeNull()
  expect(webSearchLinks('Links: [{"title":"Permissions","url":"https://exam')).toBeNull()
})
