import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Local wall-clock stamp (`2026-09-04_08-18-02`): the file is named for the person's clock, not UTC. */
export function fileStamp(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}`
}

/**
 * Write a capture as `<name>-<stamp>.png` (or another picture's extension) in `directory`, never over another
 * file. The stamp is to the second, so a second capture within it (an agent
 * taking two in a row) is numbered `-2`, `-3`, … instead of replacing the
 * first, which an earlier message may already show. Returns the path written.
 */
export async function writeCaptureFile(
  directory: string,
  name: string,
  data: Uint8Array,
  now = new Date(),
  extension = 'png',
): Promise<string> {
  const base = `${name}-${fileStamp(now)}`
  for (let n = 1; ; n += 1) {
    const file = join(directory, n === 1 ? `${base}.${extension}` : `${base}-${n}.${extension}`)
    try {
      await writeFile(file, data, { flag: 'wx' })
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 1000) throw error
    }
  }
}
