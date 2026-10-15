const { execFile } = require('child_process')
const path = require('path')

const rootDir = path.resolve(__dirname, '..')
const turboCli = require.resolve('turbo/bin/turbo')
const MAX_OUTPUT_BUFFER = 50 * 1024 * 1024

function ignoreBrokenPipe(stream) {
  stream.on('error', (error) => {
    if (error.code !== 'EPIPE') throw error
  })
}

ignoreBrokenPipe(process.stdout)
ignoreBrokenPipe(process.stderr)

function run(name, args) {
  console.log(`Starting ${name}...`)

  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [turboCli, ...args],
      {
        cwd: rootDir,
        env: {
          ...process.env,
          LUMEN_BUILD_RUNTIME: `${process.version}|${process.platform}|${process.arch}`,
        },
        windowsHide: true,
        maxBuffer: MAX_OUTPUT_BUFFER,
      },
      (error) => {
        if (error) {
          reject(error)
          return
        }

        resolve()
      },
    )

    child.stdout?.pipe(process.stdout)
    child.stderr?.pipe(process.stderr)
    child.once('error', reject)
  })
}

async function main() {
  // One scheduler/hash pass instead of three independent Turbo processes.
  // The three gates still run concurrently; --continue collects every failure
  // and Turbo exits nonzero if any gate failed. Do not use --parallel here:
  // it would ignore task dependencies if we add upstream checks later.
  await run('type checking, linting and production bundle', [
    'run',
    'typecheck',
    'lint',
    'build:export:bundle',
    '--filter=@flow/reader',
    '--concurrency=3',
    '--continue',
    '--output-logs=errors-only',
  ])

  console.log('Release reader build completed successfully.')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
