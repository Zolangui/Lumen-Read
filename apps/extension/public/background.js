/* eslint-disable no-undef */
// A generic browser action handler for both Chrome and Firefox,
// and for both Manifest V2 and V3.

// Check if the 'browser' namespace is available, otherwise fall back to 'chrome'.
const api = typeof browser !== 'undefined' ? browser : chrome

// In Manifest V3, the 'action' API replaced 'browserAction'.
const actionApi = api.action || api.browserAction

actionApi.onClicked.addListener((tab) => {
  api.tabs.create({
    url: 'index.html',
    index: tab.index + 1,
  })
})
