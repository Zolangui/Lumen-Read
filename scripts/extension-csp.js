const fs = require('fs/promises')
const path = require('path')

// Keep the exact, narrowly targeted production transformations. This is not a
// general-purpose eval rewriter: unknown constructs remain subject to review.
function hardenGeneratedJavaScript(content) {
  return (
    content
      // Webpack, Core-JS and Lodash legacy global-object fallbacks.
      .replace(
        /return this\|\|new Function\((['"])return this\1\)\(\)/g,
        'return this||globalThis',
      )
      .replace(/Function\((['"])return this\1\)\(\)/g, 'globalThis')
      // Browserify setImmediate's obsolete string callback, unused by Lumen.
      .replace(/new Function\(""\+([A-Za-z_$][\w$]*)\)/g, '() => {}')
      // Optional Node-only protobuf/vm fallbacks, unused under extension CSP.
      .replaceAll('eval("quire".replace(/^/,"re"))', '(() => undefined)')
      .replace(
        /eval\(this\.code\)/g,
        '(() => { throw new Error("Dynamic script execution is disabled") })()',
      )
  )
}

async function removeWebpackFunctionFallbacks(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const files = entries.filter(
    (entry) => entry.isFile() && /\.js$/i.test(entry.name),
  )
  let cursor = 0
  let updatedFiles = 0
  // Bound outstanding reads/writes instead of serializing every chunk or opening
  // every asset at once. Each packaged JS file is still scanned on every build.
  await Promise.all(
    Array.from({ length: Math.min(8, files.length) }, async () => {
      while (cursor < files.length) {
        const entry = files[cursor++]
        const filePath = path.join(directory, entry.name)
        const content = await fs.readFile(filePath, 'utf8')
        const hardened = hardenGeneratedJavaScript(content)
        if (hardened !== content) {
          await fs.writeFile(filePath, hardened, 'utf8')
          updatedFiles += 1
        }
      }
    }),
  )
  for (const entry of entries) {
    if (entry.isDirectory()) {
      updatedFiles += await removeWebpackFunctionFallbacks(
        path.join(directory, entry.name),
      )
    }
  }
  return updatedFiles
}

// Write the reader's JS once, already hardened, rather than bulk-copying it and
// immediately rewriting the large changed chunks. Keep the final full-directory
// scan too: extension-owned/overridden scripts must receive the same checks.
async function copyHardenedJavaScript(
  sourceDirectory,
  destinationDirectory,
  includeFile = () => true,
) {
  const entries = await fs.readdir(sourceDirectory, { withFileTypes: true })
  const files = entries.filter(
    (entry) =>
      entry.isFile() &&
      /\.js$/i.test(entry.name) &&
      includeFile(path.join(sourceDirectory, entry.name)),
  )
  await fs.mkdir(destinationDirectory, { recursive: true })
  let cursor = 0
  let hardenedFiles = 0
  await Promise.all(
    Array.from({ length: Math.min(8, files.length) }, async () => {
      while (cursor < files.length) {
        const entry = files[cursor++]
        const bytes = await fs.readFile(path.join(sourceDirectory, entry.name))
        const source = bytes.toString('utf8')
        const hardened = hardenGeneratedJavaScript(source)
        const changed = hardened !== source
        await fs.writeFile(
          path.join(destinationDirectory, entry.name),
          changed ? hardened : bytes,
        )
        if (changed) hardenedFiles += 1
      }
    }),
  )
  for (const entry of entries) {
    if (
      entry.isDirectory() &&
      includeFile(path.join(sourceDirectory, entry.name))
    ) {
      hardenedFiles += await copyHardenedJavaScript(
        path.join(sourceDirectory, entry.name),
        path.join(destinationDirectory, entry.name),
        includeFile,
      )
    }
  }
  return hardenedFiles
}

module.exports = {
  hardenGeneratedJavaScript,
  removeWebpackFunctionFallbacks,
  copyHardenedJavaScript,
}
