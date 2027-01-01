const path = require('node:path')

const template = require('../apps/extension/manifests/firefox_manifest_v3.json')

// Resolve public configuration the same way as the production reader, including
// .env.production.local. Never copy the client id into the manifest.
function configuredClientId(readerDir) {
  const next = require.resolve('next/package.json', { paths: [readerDir] })
  const { loadEnvConfig } = require(require.resolve('@next/env', {
    paths: [path.dirname(next)],
  }))
  return loadEnvConfig(readerDir, false).combinedEnv
    .NEXT_PUBLIC_DROPBOX_CLIENT_ID
}

function firefoxManifest(clientId) {
  const manifest = JSON.parse(JSON.stringify(template))
  if (clientId?.trim()) {
    manifest.permissions.push('identity')
    manifest.optional_host_permissions.push(
      'https://api.dropboxapi.com/*',
      'https://content.dropboxapi.com/*',
    )
    manifest.browser_specific_settings.gecko.data_collection_permissions.optional.push(
      'technicalAndInteraction',
    )
  }
  return manifest
}

module.exports = { configuredClientId, firefoxManifest }
