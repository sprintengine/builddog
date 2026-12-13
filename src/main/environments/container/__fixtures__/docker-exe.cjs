// A stand-in for `docker.exe`, for the tests of Docker on Windows
// (windows-docker-driver.test.ts). It runs no Docker. It records the
// arguments that it was given, what it read on stdin and its PATH, as one JSON
// line in the file named by STAND_IN_LOG, and prints the first set answer in
// STAND_IN_ANSWERS whose `when` begins its arguments, joined with spaces.
//
// An answer is { when, stdout?, stderr?, code?, after?, echo?, hang? }.
// `after: n` uses it only once n calls with the same `when` came before it.
// `echo` copies stdin to stdout until stdin ends, as a shell that a channel's
// pipes reach. `hang` starts a child of this same Node that holds stdout open,
// as `docker-buildx.exe` does under `docker build`, records its pid, and never
// ends. Nothing else is ever started.

const fs = require('node:fs')

const args = process.argv.slice(2)
const joined = args.join(' ')
const logFile = process.env.STAND_IN_LOG
const answers = JSON.parse(fs.readFileSync(process.env.STAND_IN_ANSWERS, 'utf8'))

const earlier = fs.existsSync(logFile)
  ? fs
      .readFileSync(logFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line).args.join(' '))
  : []

const answer = answers.find(
  (each) =>
    joined.startsWith(each.when) &&
    earlier.filter((before) => before.startsWith(each.when)).length >= (each.after ?? 0),
) ?? { stderr: `the stand-in has no answer for: ${joined}\n`, code: 1 }

if (answer.hang) {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  fs.appendFileSync(logFile, JSON.stringify({ args, child: child.pid, path: process.env.PATH }) + '\n')
  setInterval(() => {}, 1000)
} else if (answer.echo) {
  fs.appendFileSync(logFile, JSON.stringify({ args, path: process.env.PATH }) + '\n')
  process.stdin.pipe(process.stdout)
  process.stdin.on('end', () => process.exit(answer.code ?? 0))
} else {
  const chunks = []
  process.stdin.on('data', (chunk) => chunks.push(chunk))
  process.stdin.on('end', () => {
    const stdin = Buffer.concat(chunks)
    fs.appendFileSync(
      logFile,
      JSON.stringify({ args, stdin: stdin.length ? stdin.toString('base64') : undefined, path: process.env.PATH }) +
        '\n',
    )
    if (answer.stdout) process.stdout.write(answer.stdout)
    if (answer.stderr) process.stderr.write(answer.stderr)
    process.exitCode = answer.code ?? 0
  })
}
