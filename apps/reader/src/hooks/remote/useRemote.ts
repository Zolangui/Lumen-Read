import useSWR from 'swr/immutable'

import {
  DATA_FILENAME,
  dropboxBooksFetcher,
  dropboxFilesFetcher,
  isDropboxAvailable,
} from '@flow/reader/sync'

export function useRemoteFiles() {
  return useSWR(isDropboxAvailable() ? '/files' : null, dropboxFilesFetcher, {
    shouldRetryOnError: false,
  })
}

export function useRemoteBooks() {
  return useSWR(
    isDropboxAvailable() ? `/${DATA_FILENAME}` : null,
    dropboxBooksFetcher,
    {
      shouldRetryOnError: false,
    },
  )
}
