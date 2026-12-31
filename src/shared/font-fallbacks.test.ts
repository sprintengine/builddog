import { expect, test } from 'vitest'

import { withoutFontFallbacks } from './font-fallbacks'

test('a font keeps its WOFF2 and loses the older copies of it', () => {
  const css =
    '@font-face{font-family:Inter;src:url(./inter-a1.woff2)format("woff2"),url(./inter-b2.woff)format("woff");unicode-range:U+??}' +
    '@font-face{font-family:KaTeX_Main;src:url("./main-c3.woff2") format("woff2"), url("./main-d4.woff") format("woff"), url("./main-e5.ttf") format("truetype")}'
  expect(withoutFontFallbacks(css)).toEqual({
    css:
      '@font-face{font-family:Inter;src:url(./inter-a1.woff2)format("woff2");unicode-range:U+??}' +
      '@font-face{font-family:KaTeX_Main;src:url("./main-c3.woff2") format("woff2")}',
    dropped: ['inter-b2.woff', 'main-d4.woff', 'main-e5.ttf'],
  })
})

test('a WOFF2 that is written into the stylesheet counts as one', () => {
  const css = 'src:url(data:font/woff2;base64,d09G+/=)format("woff2"),url(./size3-f6.ttf)format("truetype")'
  expect(withoutFontFallbacks(css)).toEqual({
    css: 'src:url(data:font/woff2;base64,d09G+/=)format("woff2")',
    dropped: ['size3-f6.ttf'],
  })
})

test('a font that comes in one format alone is left as it is', () => {
  const css = '@font-face{font-family:codicon;src:url(./codicon-g7.ttf)format("truetype")}'
  expect(withoutFontFallbacks(css)).toEqual({ css, dropped: [] })
})
