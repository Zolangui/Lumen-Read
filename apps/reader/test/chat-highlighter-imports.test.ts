import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const readerRoot = path.resolve(__dirname, '..')
const readerRequire = createRequire(path.join(readerRoot, 'package.json'))
const { build } = readerRequire('esbuild')
const React = readerRequire('react')
const { renderToStaticMarkup } = readerRequire('react-dom/server')
const engineRequire = createRequire(
  path.resolve(readerRoot, '../../packages/epub-engine/package.json'),
)
const { JSDOM } = engineRequire('jsdom')
let dom: any

// Bundle the actual before/after imports with browser resolution, rather than
// requiring the package's CommonJS barrel (which cannot load ESM refractor in
// Node 18). Both fixtures register exactly the same grammars as ChatMessage.
const beforeImports = `
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark } from 'react-syntax-highlighter/dist/cjs/styles/prism'
`
const registrations = `
import json from 'react-syntax-highlighter/dist/cjs/languages/prism/json'
import markdown from 'react-syntax-highlighter/dist/cjs/languages/prism/markdown'
import python from 'react-syntax-highlighter/dist/cjs/languages/prism/python'
import ts from 'react-syntax-highlighter/dist/cjs/languages/prism/typescript'
SyntaxHighlighter.registerLanguage('typescript', ts)
SyntaxHighlighter.registerLanguage('json', json)
SyntaxHighlighter.registerLanguage('python', python)
SyntaxHighlighter.registerLanguage('markdown', markdown)
export { SyntaxHighlighter, oneDark }
`

async function bundle(imports: string) {
  const result = await build({
    stdin: {
      contents: imports + registrations,
      resolveDir: readerRoot,
      sourcefile: 'chat-highlight-fixture.js',
    },
    absWorkingDir: readerRoot,
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    external: ['react'],
    metafile: true,
    write: false,
  })
  const fixtureModule = { exports: {} as any }
  vm.runInNewContext(result.outputFiles[0].text, {
    module: fixtureModule,
    exports: fixtureModule.exports,
    require: readerRequire,
    console,
    document: dom.window.document,
  })
  return {
    ...fixtureModule.exports,
    inputs: Object.keys(result.metafile.inputs),
  }
}

describe('direct chatbot highlighter imports', () => {
  let before: any
  let after: any
  beforeAll(async () => {
    dom = new JSDOM('')
    const component = fs.readFileSync(
      path.join(readerRoot, 'src/components/ChatMessage.tsx'),
      'utf8',
    )
    const imports = component
      .split(/\r?\n/)
      .filter(
        (line) =>
          line.startsWith('import ') &&
          (line.includes('SyntaxHighlighter') || line.includes('oneDark')),
      )
      .join('\n')
    expect(imports).toContain('dist/esm/prism-light')
    expect(imports).toContain('dist/cjs/styles/prism/one-dark')
    before = await bundle(beforeImports)
    after = await bundle(imports)
  }, 30000)
  afterAll(() => dom?.window.close())

  it('preserves the complete One Dark theme', () => {
    expect(after.oneDark).toEqual(before.oneDark)
  })

  it.each([
    ['typescript', 'const value: number = 42; // comment'],
    ['json', '{"name":"Lumen", "ready":true}'],
    ['python', 'def greet(name):\n    return f"Hello {name}"'],
    ['markdown', '# Heading\n\n**bold** and [link](https://example.com)'],
    ['javascript', 'const value = "<script>alert(1)</script>";'],
    ['unknown-language', '<img src=x onerror=alert(1)> & plain text'],
  ])(
    'preserves rendered tokens, colors and escaping for %s',
    (language, code) => {
      const render = (fixture: any) =>
        renderToStaticMarkup(
          React.createElement(
            fixture.SyntaxHighlighter,
            {
              language,
              style: fixture.oneDark,
              PreTag: 'div',
              customStyle: { margin: 0, borderRadius: 0, fontSize: '12px' },
            },
            code,
          ),
        )
      const previous = render(before)
      const current = render(after)
      expect(current).toBe(previous)
      if (language !== 'unknown-language') expect(current).toContain('<span')
      expect(current).not.toContain('<script>')
      expect(current).not.toContain('<img src=x')
    },
  )

  it('does not traverse unused highlighting engines, grammars and theme barrels', () => {
    const excluded = [
      /(?:^|\/)highlight\.js\//,
      /(?:^|\/)refractor\/lib\/all\.js$/,
      /styles\/prism\/index\.js$/,
    ]
    for (const expression of excluded) {
      expect(
        before.inputs.some((input: string) => expression.test(input)),
      ).toBe(true)
      expect(after.inputs.some((input: string) => expression.test(input))).toBe(
        false,
      )
    }
    expect(after.inputs.length).toBeLessThan(before.inputs.length / 2)
  })
})
