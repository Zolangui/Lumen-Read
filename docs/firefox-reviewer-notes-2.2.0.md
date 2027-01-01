# Lumen Read 2.2.0 for Firefox

## Build from source

The source ZIP is a Git archive of the release commit. It includes the TypeScript and React sources, the EPUB engine, tests, build scripts, pinned dependencies in pnpm-lock.yaml, and bundled assets. Both ZIP archives exclude EPUB files.

I built the package on Windows x64 with Node.js 18.20.8 and pnpm 10.6.4. Use a clean checkout, with no local environment files or Dropbox client ID. Dependency installation needs internet access. From the repository root run

```sh
corepack enable
corepack prepare pnpm@10.6.4 --activate
pnpm install --frozen-lockfile
pnpm package:firefox
```

The output is `apps/Lumen-firefox.zip`, with the same unpacked files in `apps/extension/dist`. Compare the extracted files because ZIP timestamps can vary. The build runs lint and type checks, exports static pages, generates the local workers and WebAssembly assets, and validates the manifest and the release output. See [build details](firefox-reviewer-notes-2.1.0.md) for the loader and bundling steps.

## Permissions and privacy

The default Firefox build requires only `storage` and declares no required data collection. Without a configured Dropbox client ID, the build omits Dropbox access, identity and the optional technical and interaction data category. See `scripts/firefox-manifest.js` and `scripts/verify-extension-output.js`. The repo supports separately configured builds, but this ZIP has no Dropbox integration.

Local reading and ZIP backups require no account. Optional model downloads, local inference and user-selected cloud providers have separate permissions. Cloud features can transmit credentials, messages and selected book content to the chosen provider only with consent. See [data handling](extension-data-consent.md). Opening the font picker tests a bounded set of local font names through FontFace in Firefox. It does not send a font list to a server.

## Review steps

The extension no longer requests the discontinued `trialML` permission or calls the experimental Firefox ML API. Local indexing runs in a worker and retains the existing model download setting.

1. Import a DRM-free EPUB. To generate a sample, run `node scripts/prepare-lumen-launch-demo.mjs` and use `artifacts/lumen-launch/small-pages-quiet-moments.epub`.
2. Open the contents panel, expand a chapter, click a title and use the back button that appears for seven seconds. Check the font picker, timer visibility and image navigation.
3. Export and restore a local backup in Settings. Check that Dropbox is unavailable. No cloud credentials are needed to test reading, navigation or backups.
4. Run `pnpm test:reader-core` and `pnpm --filter @flow/epub-engine exec vitest run` for automated coverage.
