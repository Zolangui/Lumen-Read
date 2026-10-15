import ePub, {
  LumenPresentationEngine,
  contrastRatio,
  parseSrgbColor,
  type Rendition,
} from '../../../../packages/epub-engine/src/index'
import { applyReaderTheme, defaultStyle } from '../../src/lib/reader-theme'

/** Real renderer + host theme API; no mocked DOM paint or presentation ledger. */
export async function runReaderThemeFixture(): Promise<void> {
  const checks: {
    id: string
    label: string
    passed: boolean
    detail?: string
  }[] = []
  const book = ePub('/fixtures/pink-callout/')
  let rendition: Rendition | undefined
  let engine: LumenPresentationEngine | undefined
  try {
    await book.ready
    rendition = book.renderTo(document.getElementById('adaptive-reader')!, {
      width: 640,
      height: 430,
      spread: 'none',
      allowScriptedContent: false,
      allowPopups: false,
    })
    rendition.themes.default(defaultStyle)
    engine = new LumenPresentationEngine(rendition, {
      resolveGeometryPipelineFingerprint: () => 'reader-theme-fixture-v1',
      resolvePolicy: () => ({
        enabled: true,
        mode: 'adaptive',
        colorScheme: 'dark',
        canvasColor: '#111827',
        publicationRevision: 'reader-theme-fixture-v1',
        analysisFingerprint: 'reader-theme-fixture-v1',
        renderingContextFingerprint: 'reader-theme-fixture-v1',
      }),
    }).attach()
    await rendition.display('reader-theme.xhtml')

    // React may publish its host theme after the first LPE outcome. The theme
    // boundary must not replace validated dark ink on an authored light canvas.
    applyReaderTheme(rendition, {
      dark: true,
      adaptive: true,
    })
    const contents = rendition.getContents()[0]!
    const doc = contents.document
    const text = doc.getElementById('prose')!
    const style = doc.defaultView!.getComputedStyle(text)
    const fill = style.getPropertyValue('-webkit-text-fill-color')
    const ink = parseSrgbColor(fill || style.color)!
    const surface = parseSrgbColor(
      doc.defaultView!.getComputedStyle(doc.documentElement).backgroundColor,
    )!
    const contrast = contrastRatio(ink, surface)
    checks.push({
      id: 'late-adaptive-theme',
      label: 'Host theme preserves readable ink on the authored light canvas',
      passed: contrast >= 4.5,
      detail: `actual ink ${style.color}, contrast ${contrast.toFixed(3)}:1`,
    })
    const linkStyle = doc.defaultView!.getComputedStyle(
      doc.getElementById('navigation')!,
    )
    const linkContrast = contrastRatio(
      parseSrgbColor(linkStyle.color)!,
      surface,
    )
    checks.push({
      id: 'late-adaptive-link-theme',
      label: 'Host theme also preserves readable navigation on a light canvas',
      passed: linkContrast >= 4.5,
      detail: `actual link ink ${
        linkStyle.color
      }, contrast ${linkContrast.toFixed(3)}:1`,
    })
    engine.detach()
    applyReaderTheme(rendition, {
      dark: true,
      backgroundColor: '#111827',
      adaptive: false,
    })
    applyReaderTheme(rendition, {
      dark: true,
      backgroundColor: '#111827',
      adaptive: true,
    })
    checks.push({
      id: 'authored-inline-restoration',
      label: 'Enabling Adaptive restores the original body ink and priority',
      passed:
        doc.body.style.getPropertyValue('color') === 'rgb(24, 24, 24)' &&
        doc.body.style.getPropertyPriority('color') === 'important' &&
        doc.body.style.getPropertyValue('background-color') === '',
      detail: `body style after ownership transfer: ${doc.body.getAttribute(
        'style',
      )}`,
    })
    applyReaderTheme(rendition, {
      dark: false,
      backgroundColor: '#ffffff',
      adaptive: false,
    })
    checks.push({
      id: 'legacy-light-theme',
      label: 'Disabling Adaptive applies the normal light theme',
      passed:
        doc.body.style.color === 'rgb(63, 72, 74)' &&
        doc.body.style.backgroundColor === 'rgb(255, 255, 255)',
    })
    applyReaderTheme(rendition, {
      dark: true,
      backgroundColor: '#111827',
      adaptive: false,
    })
    // A newly loaded section also receives registered overrides. Transferring
    // ownership must restore its own source declarations, not an old iframe's.
    await rendition.redisplay('reader-theme.xhtml')
    applyReaderTheme(rendition, {
      dark: true,
      backgroundColor: '#111827',
      adaptive: true,
    })
    const freshBody = rendition.getContents()[0]!.document.body
    checks.push({
      id: 'new-iframe-restoration',
      label: 'Adaptive restores authored paint in newly paginated sections',
      passed:
        freshBody.style.color === 'rgb(24, 24, 24)' &&
        freshBody.style.getPropertyPriority('color') === 'important' &&
        freshBody.style.backgroundColor === '',
    })
    for (const dark of [false, true, false, true]) {
      applyReaderTheme(rendition, {
        dark,
        backgroundColor: dark ? '#111827' : '#ffffff',
        adaptive: true,
      })
    }
    checks.push({
      id: 'repeated-adaptive-theme',
      label: 'Repeated scheme changes preserve the authored foreground',
      passed:
        freshBody.style.color === 'rgb(24, 24, 24)' &&
        freshBody.style.getPropertyPriority('color') === 'important' &&
        freshBody.style.backgroundColor === '',
    })
    const result = {
      status: checks.every((check) => check.passed) ? 'passed' : 'failed',
      fixture: 'reader-theme',
      browser: navigator.userAgent,
      checks,
      published: { surface: '#fff4e7', text: '#181818' },
      adaptive: { surface: '#fff4e7', text: 'rgb(24, 24, 24)', contrast },
    }
    await fetch('/fixture-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result),
    })
  } catch (error) {
    await fetch('/fixture-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'failed',
        fixture: 'reader-theme',
        browser: navigator.userAgent,
        checks,
        error: String(error),
      }),
    })
  } finally {
    engine?.detach()
    rendition?.destroy()
    book.destroy()
  }
}
