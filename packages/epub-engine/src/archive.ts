import JSZip from 'jszip'

import { handleResponse as _handleResponse, EpubError } from './utils/core'
import mime from './utils/mime'
import Path from './utils/path'
import request from './utils/request'

const _URL = typeof window !== 'undefined' ? window.URL : URL

/**
 * Handles Unzipping a requesting files from an Epub Archive
 * @class
 */
class Archive {
  zip: JSZip | undefined
  urlCache: Record<string, string>
  private readonly pendingUrls = new Map<string, Promise<string>>()

  constructor() {
    this.zip = undefined!
    this.urlCache = Object.create(null)

    this.checkRequirements()
  }

  /**
   * Checks to see if JSZip exists in global namspace,
   * Requires JSZip if it isn't there
   * @private
   */
  checkRequirements(): void {
    try {
      this.zip = new JSZip()
    } catch (_e) {
      throw new Error('JSZip lib not loaded')
    }
  }

  /**
   * Open an archive
   * @param  {binary} input
   * @param  {boolean} [isBase64] tells JSZip if the input data is base64 encoded
   * @return {Promise} zipfile
   */
  open(input: ArrayBuffer | string | Blob, isBase64?: boolean): Promise<JSZip> {
    return this.zip!.loadAsync(input, { base64: isBase64 })
  }

  /**
   * Load and Open an archive
   * @param  {string} zipUrl
   * @param  {boolean} [isBase64] tells JSZip if the input data is base64 encoded
   * @return {Promise} zipfile
   */
  openUrl(zipUrl: string, isBase64?: boolean): Promise<JSZip> {
    return request(zipUrl, 'binary').then((data) => {
      return this.zip!.loadAsync(data as ArrayBuffer, { base64: isBase64 })
    })
  }

  /**
   * Request a url from the archive
   * @param  {string} url  a url to request from the archive
   * @param  {string} [type] specify the type of the returned result
   * @return {Promise<Blob | string | JSON | Document | XMLDocument>}
   */
  async request(url: string, type?: string): Promise<unknown> {
    const path = new Path(url)

    // If type isn't set, determine it from the file extension
    if (!type) {
      type = path.extension
    }

    const response = type === 'blob' ? this.getBlob(url) : this.getText(url)

    if (!response) {
      throw new EpubError('File not found in the epub: ' + url)
    }

    const r = await response
    return this.handleResponse(r, type)
  }

  /**
   * Handle the response from request
   * @private
   * @param  {any} response
   * @param  {string} [type]
   * @return {any} the parsed result
   */
  handleResponse(
    response: string | Blob,
    type?: string,
  ): Document | object | Blob | string {
    return _handleResponse(response, type)
  }

  /**
   * Get a Blob from Archive by Url
   * @param  {string} url
   * @param  {string} [mimeType]
   * @return {Blob}
   */
  getBlob(url: string, mimeType?: string): Promise<Blob> | undefined {
    const decodedUrl = decodeURIComponent(url.substr(1)) // Remove first slash
    const entry = this.zip!.file(decodedUrl)

    if (entry) {
      mimeType = mimeType || mime.lookup(entry.name)
      return entry.async('uint8array').then(function (uint8array: Uint8Array) {
        return new Blob([uint8array as BlobPart], { type: mimeType })
      })
    }
    return undefined
  }

  /**
   * Get Text from Archive by Url
   * @param url
   * @param _encoding
   * @return text content
   */
  getText(url: string, _encoding?: string): Promise<string> | undefined {
    const decodedUrl = decodeURIComponent(url.substr(1)) // Remove first slash
    const entry = this.zip!.file(decodedUrl)

    if (entry) {
      return entry.async('string').then(function (text: string) {
        return text
      })
    }
    return undefined
  }

  /**
   * Get a base64 encoded result from Archive by Url
   * @param  {string} url
   * @param  {string} [mimeType]
   * @return {string} base64 encoded
   */
  getBase64(url: string, mimeType?: string): Promise<string> | undefined {
    const decodedUrl = decodeURIComponent(url.substr(1)) // Remove first slash
    const entry = this.zip!.file(decodedUrl)

    if (entry) {
      mimeType = mimeType || mime.lookup(entry.name)
      return entry.async('base64').then(function (data: string) {
        return 'data:' + mimeType + ';base64,' + data
      })
    }
    return undefined
  }

  /**
   * Create a Url from an unarchived item
   * @param  {string} url
   * @param  {object} [options.base64] use base64 encoding or blob url
   * @return {Promise} url promise with Url string
   */
  async createUrl(
    url: string,
    options?: { base64?: boolean },
  ): Promise<string> {
    const cached = this.urlCache[url] ?? this.pendingUrls.get(url)
    if (cached) return cached
    if (!this.zip) throw new DOMException('Archive closed', 'AbortError')

    // The gallery and the rendition can ask for the same image while
    // JSZip is still decompressing it. Only one URL should own that blob.
    const data = options?.base64 ? this.getBase64(url) : this.getBlob(url)
    if (!data) throw new EpubError('File not found in the epub: ' + url)
    const pending: Promise<string> = data.then((value) => {
      if (this.pendingUrls.get(url) !== pending) {
        throw new DOMException('Archive resource released', 'AbortError')
      }
      const result =
        typeof value === 'string' ? value : _URL.createObjectURL(value)
      this.urlCache[url] = result
      return result
    })
    this.pendingUrls.set(url, pending)
    try {
      return await pending
    } finally {
      if (this.pendingUrls.get(url) === pending) this.pendingUrls.delete(url)
    }
  }

  /**
   * Revoke Temp Url for a archive item
   * @param  {string} url url of the item in the archive
   */
  revokeUrl(url: string): void {
    this.pendingUrls.delete(url)
    const fromCache = this.urlCache[url]
    delete this.urlCache[url]
    if (fromCache?.startsWith('blob:')) _URL.revokeObjectURL(fromCache)
  }

  destroy(): void {
    this.pendingUrls.clear()
    for (const key in this.urlCache) this.revokeUrl(key)
    this.zip = undefined
  }
}

export default Archive
