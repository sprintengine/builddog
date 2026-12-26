import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { filesApi } from '../studio/files'
import { writeClipboardImage } from './clipboardImage'

import {
  pastedImagePaths,
  pathsForPathlessFiles,
  quotePromptPath,
  readPastedImagePaths,
  sortDroppedFiles,
  sortFiles,
  sortPaste,
  splitShellWords,
} from './imageFileTransfer'

test('a pasted screenshot path is read however it was quoted', () => {
  const path = '/var/folders/x1/T/TemporaryItems/Screenshot 2026-09-27 at 22.41.31.png'
  assert.deepEqual(pastedImagePaths(`'${path}'`), [path])
  assert.deepEqual(pastedImagePaths(`"${path}"`), [path])
  assert.deepEqual(pastedImagePaths(path.replace(/ /g, '\\ ')), [path])
  assert.deepEqual(pastedImagePaths(`${path}\n`), [path], 'a trailing newline is not part of the path')
  assert.deepEqual(pastedImagePaths(path), [path], 'one path pasted bare keeps its spaces')
})

test('several pasted image paths are each read, in order', () => {
  assert.deepEqual(pastedImagePaths("'/Users/dev/a b.png' /Users/dev/c.JPG\n/Users/dev/d\\ e.webp"), [
    '/Users/dev/a b.png',
    '/Users/dev/c.JPG',
    '/Users/dev/d e.webp',
  ])
  assert.deepEqual(pastedImagePaths('file:///Users/dev/shot%201.gif'), ['/Users/dev/shot 1.gif'])
  assert.deepEqual(pastedImagePaths('C:\\Users\\dev\\Pictures\\shot.png'), ['C:\\Users\\dev\\Pictures\\shot.png'])
  assert.deepEqual(pastedImagePaths('"C:\\Users\\dev\\shot one.png"'), ['C:\\Users\\dev\\shot one.png'])
})

test('a paste that is anything more than image paths stays text', () => {
  for (const text of [
    '',
    'look at /Users/dev/a.png',
    '/Users/dev/notes.txt',
    'relative/shot.png',
    "'/Users/dev/unclosed.png",
    '/Users/dev/a.png and more words',
    '/Users/dev/a.png\n/Users/dev/b.pdf',
    '~/Desktop/shot.png',
    '/Users/dev/compare this with /Users/dev/shot.png',
  ]) {
    assert.equal(pastedImagePaths(text), null, JSON.stringify(text))
  }
})

test('an image inside the project is typed as its path; only one from outside attaches', () => {
  const roots = ['/Users/dev/repo']
  assert.equal(pastedImagePaths('/Users/dev/repo/public/logo.png', roots), null, 'the agent can open it itself')
  assert.equal(pastedImagePaths("'/Users/dev/repo/docs/shot one.png'", roots), null)
  assert.deepEqual(pastedImagePaths('/Users/dev/Downloads/logo.png', roots), ['/Users/dev/Downloads/logo.png'])
  assert.deepEqual(pastedImagePaths('/var/folders/x1/T/shot.png', roots), ['/var/folders/x1/T/shot.png'])
  assert.deepEqual(
    pastedImagePaths('/Users/dev/repository-assets/a.png', roots),
    ['/Users/dev/repository-assets/a.png'],
    'a sibling that shares the prefix is outside',
  )
  assert.equal(
    pastedImagePaths('/Users/dev/Downloads/a.png /Users/dev/repo/b.png', roots),
    null,
    'a paste naming both kinds stays text whole',
  )
  assert.equal(pastedImagePaths('C:\\Users\\dev\\Repo\\shot.png', ['c:/Users/dev/Repo/']), null)
  assert.deepEqual(pastedImagePaths('/Users/dev/repo/a.png', ['']), ['/Users/dev/repo/a.png'], 'no root, no rule')
})

test('a pasted WSL path to a file in a Windows workspace stays text', () => {
  assert.equal(pastedImagePaths('/mnt/c/Users/dev/repo/shot.png', ['C:\\Users\\dev\\repo']), null)
  assert.deepEqual(pastedImagePaths('/mnt/c/Users/dev/other/shot.png', ['C:\\Users\\dev\\repo']), [
    '/mnt/c/Users/dev/other/shot.png',
  ])
})

test('words split the way a shell splits them', () => {
  assert.deepEqual(splitShellWords(`a 'b c' "d \\" e" f\\ g`), ['a', 'b c', 'd " e', 'f g'])
  assert.equal(splitShellWords('ends with \\'), null)
})

test('a dropped path is quoted only when it needs it, and reads back as the one path', () => {
  assert.equal(quotePromptPath('/Users/dev/project/src/app.ts'), '/Users/dev/project/src/app.ts')
  assert.equal(quotePromptPath('/Users/dev/Desktop/Q3 budget.xlsx'), "'/Users/dev/Desktop/Q3 budget.xlsx'")
  // An apostrophe would end a single-quoted path, so it is spliced out.
  const apostrophe = "/Users/dev/Desktop/Dev's Files/notes.md"
  assert.equal(quotePromptPath(apostrophe), `'/Users/dev/Desktop/Dev'"'"'s Files/notes.md'`)
  assert.deepEqual(splitShellWords(quotePromptPath(apostrophe)), [apostrophe])
  assert.deepEqual(splitShellWords(quotePromptPath("/Users/dev/it's.md")), ["/Users/dev/it's.md"])
  // A Windows path takes double quotes, which none can contain.
  assert.equal(quotePromptPath("C:\\Users\\dev\\Dev's Files\\a.txt"), `"C:\\Users\\dev\\Dev's Files\\a.txt"`)
  assert.equal(quotePromptPath('\\\\build-box\\share\\My Docs'), '"\\\\build-box\\share\\My Docs"')
})

test('pasted paths are read into image files at paste time, or not at all', async () => {
  const read = async (path: string) => {
    if (path.endsWith('gone.png'))
      throw new Error(
        "Error invoking remote method 'fs:read-image-data-url': Error: ENOENT: no such file or directory, stat",
      )
    return 'data:image/png;base64,iVBORw0K'
  }
  const read1 = await readPastedImagePaths(['/Users/dev/Screenshot one.png'], read)
  assert.equal(read1.ok, true)
  if (read1.ok) {
    assert.equal(read1.files[0]?.name, 'Screenshot one.png')
    assert.equal(read1.files[0]?.type, 'image/png')
    assert.equal(read1.files[0]?.size, 6)
  }
  assert.deepEqual(await readPastedImagePaths(['/Users/dev/a.png', '/Users/dev/gone.png'], read), {
    ok: false,
    message: "Couldn't attach gone.png: the file no longer exists.",
  })
})

test('a pasted path is read to be attached, so a screenshot larger than a preview still attaches', async () => {
  // A 12 MB Retina screenshot: over the preview's ceiling, under the attachment's.
  const twelveMegabytes = Buffer.alloc(12 * 1024 * 1024, 0x89).toString('base64')
  const read = vi
    .spyOn(filesApi, 'readImageDataUrl')
    .mockImplementation(async (path, options) =>
      options?.purpose === 'attach' ? `data:image/png;base64,${twelveMegabytes}` : Promise.reject(new Error(path)),
    )
  try {
    const attached = await readPastedImagePaths(['/Users/dev/Desktop/Screenshot.png'])
    assert.equal(attached.ok, true)
    if (attached.ok) assert.equal(attached.files[0]?.size, 12 * 1024 * 1024)
    assert.deepEqual(read.mock.calls, [['/Users/dev/Desktop/Screenshot.png', { purpose: 'attach' }]])
    // One over the attachment's ceiling is refused in the words the server answered with.
    read.mockRejectedValue(new Error('it is 21.0 MiB, and the limit for images is 20.0 MiB.'))
    assert.deepEqual(await readPastedImagePaths(['/Users/dev/Desktop/Huge.png']), {
      ok: false,
      message: "Couldn't attach Huge.png: it is 21.0 MiB, and the limit for images is 20.0 MiB.",
    })
  } finally {
    read.mockRestore()
  }
})

test('a file with no path is uploaded where the shell can, and refused by name where it cannot', async () => {
  const file = { name: 'report.pdf' } as File
  const withApi = async (api: unknown, run: () => Promise<void>) => {
    const holder = globalThis as { window?: unknown }
    const before = holder.window
    holder.window = { api }
    try {
      await run()
    } finally {
      holder.window = before
    }
  }
  await withApi({ clientCapabilities: ['file-uploads'], uploadFiles: async () => ['/srv/up/report.pdf'] }, async () =>
    assert.deepEqual(await pathsForPathlessFiles([file]), { paths: ['/srv/up/report.pdf'], message: null }),
  )
  await withApi(
    {
      clientCapabilities: ['file-uploads'],
      uploadFiles: async () => {
        throw new Error('That file is too large to upload. The limit is 50 MB.')
      },
    },
    async () =>
      assert.deepEqual(await pathsForPathlessFiles([file]), {
        paths: [],
        message: 'That file is too large to upload. The limit is 50 MB.',
      }),
  )
  // A desktop window has no uploads: the drop is refused as before.
  await withApi({}, async () => {
    const answer = await pathsForPathlessFiles([file])
    assert.deepEqual(answer.paths, [])
    assert.match(answer.message ?? '', /report\.pdf isn’t saved on this computer/u)
  })
})

test('a file from the system is attached by path, an image attaches as an image where it can, and a pathless one waits for upload', () => {
  const holder = globalThis as { window?: unknown }
  const before = holder.window
  const attached: string[] = []
  const paths = new Map<unknown, string>()
  holder.window = {
    api: {
      // The path is read through `attachFile`, which is what tells main the
      // person attached it: only such a path opens from its card.
      attachFile: (file: unknown) => {
        const path = paths.get(file) ?? ''
        if (path) attached.push(path)
        return path
      },
      getPathForFile: (file: unknown) => paths.get(file) ?? '',
    },
  }
  try {
    const sheet = { name: 'Q3 budget.xlsx', type: 'application/vnd.ms-excel' } as File
    const shot = { name: 'shot.png', type: 'image/png' } as File
    const web = { name: 'from-a-page.pdf', type: 'application/pdf' } as File
    paths.set(sheet, '/Users/dev/Desktop/Q3 budget.xlsx')
    paths.set(shot, '/Users/dev/Desktop/shot.png')
    assert.deepEqual(sortFiles([sheet, shot, web], { attachImages: true, attachByPath: true }), {
      paths: [],
      files: ['/Users/dev/Desktop/Q3 budget.xlsx'],
      images: [shot],
      pathless: [web],
    })
    // Where the provider reads no images, a picture is a file like any other.
    assert.deepEqual(sortFiles([shot], { attachImages: false, attachByPath: true }), {
      paths: [],
      files: ['/Users/dev/Desktop/shot.png'],
      images: [],
      pathless: [],
    })
    assert.deepEqual(attached, ['/Users/dev/Desktop/Q3 budget.xlsx', '/Users/dev/Desktop/shot.png'])

    // A raw DNG original is a file whatever type it is labelled with: sent as
    // the PNG or JPEG it claims to be, its bytes would not decode.
    const raws = ['image/png', 'image/jpeg', 'image/tiff', ''].map((type) => ({ name: 'photo.DNG', type }) as File)
    raws.forEach((raw) => paths.set(raw, '/Users/dev/Desktop/photo.DNG'))
    assert.deepEqual(sortFiles(raws, { attachImages: true, attachByPath: true }), {
      paths: [],
      files: raws.map(() => '/Users/dev/Desktop/photo.DNG'),
      images: [],
      pathless: [],
    })
    const exported = { name: 'export.dng.png', type: 'image/png' } as File
    assert.deepEqual(sortFiles([exported], { attachImages: true, attachByPath: true }).images, [exported])
    attached.length = 2

    // Where files are typed as paths (a chat on another machine), a file is its
    // typed path, and main is not told about a file no card will show.
    assert.deepEqual(sortFiles([sheet, shot, web], { attachImages: true, attachByPath: false }), {
      paths: ['/Users/dev/Desktop/Q3 budget.xlsx'],
      files: [],
      images: [shot],
      pathless: [web],
    })
    assert.equal(attached.length, 2, 'nothing more was registered')

    // A drag out of the studio's own Files pane is a reference into the project: typed, never a card.
    const payload = JSON.stringify({
      version: 1,
      workspaceId: 'workspace',
      rootPath: '/Users/dev/project',
      files: [{ path: '/Users/dev/project/src/app.ts', name: 'app.ts' }],
    })
    const studioDrag = {
      types: ['application/x-builddog-file-drop'],
      items: [],
      files: [],
      getData: (type: string) => (type === 'application/x-builddog-file-drop' ? payload : ''),
    } as unknown as DataTransfer
    assert.deepEqual(sortDroppedFiles(studioDrag, { attachImages: true, attachByPath: true }), {
      paths: ['/Users/dev/project/src/app.ts'],
      files: [],
      images: [],
      pathless: [],
    })
  } finally {
    holder.window = before
  }
})

test('a paste attaches the pictures that are part of it, and never a picture of its words', () => {
  const onDisk = new Map<unknown, string>()
  vi.stubGlobal('window', {
    api: { getPathForFile: (file: unknown) => onDisk.get(file) ?? '', attachFile: () => '/Users/dev/notes.md' },
  })
  try {
    const picture = { name: 'image.png', type: 'image/png' } as File
    const paste = (files: File[], text = '', html = '') => {
      const data = {
        types: ['Files', 'text/plain', 'text/html'],
        items: files.map((each) => ({ kind: 'file', getAsFile: () => each })),
        files,
        getData: (type: string) => (type === 'text/plain' ? text : type === 'text/html' ? html : ''),
      } as unknown as DataTransfer
      const { images, words } = sortPaste(data, { attachImages: true, attachByPath: true })
      return { images: images.length, words }
    }
    // A screenshot alone has no words to type.
    assert.deepEqual(paste([picture]), { images: 1, words: false })
    assert.deepEqual(paste([picture], '  '), { images: 1, words: false })
    // Cells or paragraphs, with a picture of them for programs that take only pictures.
    assert.deepEqual(paste([picture], 'Total\t42', '<table><tr><td>Total</td><td>42</td></tr></table>'), {
      images: 0,
      words: true,
    })
    assert.deepEqual(paste([picture], 'Dear all,'), { images: 0, words: true })
    // A document's selection that holds a picture.
    assert.deepEqual(paste([picture], 'See the chart', '<p>See the chart <img src="x.png"></p>'), {
      images: 1,
      words: true,
    })
    // A picture copied from a page, with its address beside it.
    assert.deepEqual(paste([picture], 'https://example.com/a.png', '<img src="https://example.com/a.png">'), {
      images: 1,
      words: false,
    })
    assert.deepEqual(paste([picture], '/private/tmp/Screenshot 1.png'), { images: 1, words: false })
    // In a browser tab a copied file has no path, only its name.
    assert.deepEqual(paste([{ name: 'shot.png', type: 'image/png' } as File], 'shot.png'), { images: 1, words: false })
    // A picture file copied from the file manager, taken as a drop of it would be.
    const fromFinder = { name: 'shot.png', type: 'image/png' } as File
    onDisk.set(fromFinder, '/Users/dev/shot.png')
    assert.deepEqual(paste([fromFinder], 'whatever it says'), { images: 1, words: false })
    // Anything else that came with it is taken as a drop of it would be.
    assert.deepEqual(paste([picture, { name: 'notes.md', type: 'text/markdown' } as File], 'notes.md'), {
      images: 1,
      words: false,
    })
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a message copied from a chat with its picture pastes as both', async () => {
  let written: { text?: string; html?: string } = {}
  vi.stubGlobal('window', {
    api: {
      getPathForFile: () => '',
      clipboardWriteImage: async (input: typeof written) => {
        written = input
      },
    },
  })
  try {
    await writeClipboardImage(
      { mediaType: 'image/png', dataBase64: 'Zm9v' },
      { text: 'What is this?', html: '<p>What is this?</p>' },
    )
    const picture = { name: 'image.png', type: 'image/png' } as File
    const data = {
      items: [{ kind: 'file', getAsFile: () => picture }],
      files: [picture],
      getData: (type: string) =>
        (type === 'text/plain' ? written.text : type === 'text/html' ? written.html : '') ?? '',
    } as unknown as DataTransfer
    const pasted = sortPaste(data, { attachImages: true, attachByPath: true })
    assert.deepEqual([pasted.images.length, pasted.words], [1, true])
  } finally {
    vi.unstubAllGlobals()
  }
})
