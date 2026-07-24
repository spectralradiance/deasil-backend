/**
 * SmugMug full sync (Node.js)
 *
 * Downloads image files from SmugMug and uploads them as Sanity assets,
 * including EXIF metadata. Use this instead of the browser sync to get
 * actual image files (the browser is blocked by CDN CORS restrictions).
 *
 * Usage:
 *   npm run smugmug-sync
 *
 * Required .env vars:
 *   VITE_SMUGMUG_API_KEY
 *   VITE_SMUGMUG_API_SECRET
 *   VITE_SMUGMUG_ACCESS_TOKEN        (from: npm run smugmug-auth)
 *   VITE_SMUGMUG_ACCESS_TOKEN_SECRET (from: npm run smugmug-auth)
 *   VITE_SMUGMUG_USER
 *   SANITY_TOKEN                     (write token from manage.sanity.io → API → Tokens)
 */

import {createClient} from '@sanity/client'
import {webcrypto} from 'crypto'
import dotenv from 'dotenv'

dotenv.config()

// ── OAuth 1.0a helpers ───────────────────────────────────────────────────────

function rfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

async function hmacSha1(signingKey: string, data: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await webcrypto.subtle.importKey('raw', enc.encode(signingKey), {name: 'HMAC', hash: 'SHA-1'}, false, ['sign'])
  return Buffer.from(await webcrypto.subtle.sign('HMAC', key, enc.encode(data))).toString('base64')
}

async function buildAuthHeader(
  method: string,
  url: string,
  consumerKey: string,
  consumerSecret: string,
  token: string,
  tokenSecret: string,
): Promise<string> {
  // Per OAuth 1.0a spec, query params from the URL must be included in the
  // parameter string for signing, and the base URL must have no query string.
  const urlObj = new URL(url)
  const baseUrl = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname}`
  const queryParams: Record<string, string> = {}
  urlObj.searchParams.forEach((v, k) => { queryParams[k] = v })

  const p: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: Math.random().toString(36).slice(2) + Date.now().toString(36),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: token,
    oauth_version: '1.0',
  }

  const allParams = {...queryParams, ...p}
  const paramStr = Object.keys(allParams).sort().map((k) => `${rfc3986(k)}=${rfc3986(allParams[k])}`).join('&')
  const base = [method.toUpperCase(), rfc3986(baseUrl), rfc3986(paramStr)].join('&')
  p.oauth_signature = await hmacSha1(`${rfc3986(consumerSecret)}&${rfc3986(tokenSecret)}`, base)

  return 'OAuth ' + Object.keys(p).map((k) => `${rfc3986(k)}="${rfc3986(p[k])}"`).join(', ')
}

// ── SmugMug API ──────────────────────────────────────────────────────────────

const API_BASE = 'https://api.smugmug.com'

interface Creds {apiKey: string; apiSecret: string; accessToken: string; accessTokenSecret: string}

async function apiGet(path: string, creds: Creds): Promise<any> {
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`
  const auth = await buildAuthHeader('GET', url, creds.apiKey, creds.apiSecret, creds.accessToken, creds.accessTokenSecret)
  const resp = await fetch(url, {headers: {Authorization: auth, Accept: 'application/json'}})
  if (!resp.ok) throw new Error(`SmugMug ${resp.status}: ${await resp.text()}`)
  return (await resp.json()).Response
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function titleFromFileName(name?: string): string {
  return name ? name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() : ''
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const required: Record<string, string | undefined> = {
    VITE_SMUGMUG_API_KEY: process.env.VITE_SMUGMUG_API_KEY,
    VITE_SMUGMUG_API_SECRET: process.env.VITE_SMUGMUG_API_SECRET,
    VITE_SMUGMUG_ACCESS_TOKEN: process.env.VITE_SMUGMUG_ACCESS_TOKEN,
    VITE_SMUGMUG_ACCESS_TOKEN_SECRET: process.env.VITE_SMUGMUG_ACCESS_TOKEN_SECRET,
    VITE_SMUGMUG_USER: process.env.VITE_SMUGMUG_USER,
    SANITY_TOKEN: process.env.SANITY_TOKEN,
  }
  const missing = Object.entries(required).filter(([, v]) => !v).map(([k]) => k)
  if (missing.length) throw new Error(`Missing env vars: ${missing.join(', ')}`)

  const creds: Creds = {
    apiKey: process.env.VITE_SMUGMUG_API_KEY!,
    apiSecret: process.env.VITE_SMUGMUG_API_SECRET!,
    accessToken: process.env.VITE_SMUGMUG_ACCESS_TOKEN!,
    accessTokenSecret: process.env.VITE_SMUGMUG_ACCESS_TOKEN_SECRET!,
  }
  const username = process.env.VITE_SMUGMUG_USER!

  const sanity = createClient({
    projectId: 'ijvdggci',
    dataset: 'production',
    apiVersion: '2024-01-01',
    token: process.env.SANITY_TOKEN,
    useCdn: false,
  })

  // ── Node-tree traversal ───────────────────────────────────────────────────

  type SyncRef = {_type: 'reference'; _ref: string; _key: string}

  async function syncPhoto(photo: any, indent: string): Promise<SyncRef | null> {
    const label = photo.Title || photo.FileName || photo.ImageKey
    try {
      const imageData = await apiGet(photo.Uris.Image.Uri, creds)
      const image = imageData.Image

      let meta: any = {}
      try {
        const metaData = await apiGet(`${photo.Uris.Image.Uri}!metadata`, creds)
        meta = metaData.ImageMetadata ?? {}
      } catch {/* no metadata available */}

      const title = photo.Title || image.Title || titleFromFileName(image.FileName || photo.FileName) || photo.ImageKey

      // Use the watermarked CDN URL at ≤1600px instead of the unwatermarked ArchivedUri.
      let downloadUrl = image.ArchivedUri
      try {
        const sizeData = await apiGet(`${photo.Uris.Image.Uri}!sizedetails`, creds)
        const details: Record<string, any> = sizeData.ImageSizeDetails ?? {}
        const sizes = Object.entries(details)
          .filter(([key, val]) => key !== 'ImageSizeOriginal' && val?.Url && val?.Width)
          .map(([, val]) => ({Url: val.Url as string, Width: val.Width as number}))
          .sort((a, b) => b.Width - a.Width)
        const best = sizes.find((s) => s.Width <= 1600) ?? sizes[0]
        if (best?.Url) downloadUrl = best.Url
      } catch {/* fall back to ArchivedUri */}

      const imgResp = await fetch(downloadUrl)
      if (!imgResp.ok) throw new Error(`Download failed: ${imgResp.status}`)
      const imgBuffer = Buffer.from(await imgResp.arrayBuffer())

      const asset = await sanity.assets.upload('image', imgBuffer, {
        filename: image.FileName || `${photo.ImageKey}.jpg`,
      })

      const doc: Record<string, any> = {
        _type: 'photograph',
        _id: `smugmug-photo-${photo.ImageKey}`,
        title,
        slug: {_type: 'slug', current: photo.ImageKey},
        image: {_type: 'image', asset: {_type: 'reference', _ref: asset._id}},
        sourceUrl: image.ArchivedUri,
      }
      if (meta.Aperture) doc.aperture = `f/${meta.Aperture}`
      if (meta.Exposure) doc.shutterSpeed = meta.Exposure
      if (meta.FocalLength) {
        const fl = parseFloat(meta.FocalLength)
        if (!isNaN(fl)) doc.focalLength = fl
      }
      if (meta.Model) doc.cameraBody = [meta.Make, meta.Model].filter(Boolean).join(' ')
      if (meta.Lens) doc.cameraLens = meta.Lens
      if (image.DateTimeOriginal) doc.captureDateTime = image.DateTimeOriginal

      await sanity.createOrReplace(doc)
      console.log(`${indent}  ✓ ${title}`)
      return {_type: 'reference', _ref: doc._id, _key: doc._id}
    } catch (err: any) {
      console.error(`${indent}  ✗ ${label}: ${err.message}`)
      return null
    }
  }

  async function syncAlbumNode(node: any, indent: string): Promise<SyncRef | null> {
    if (!node.Uris?.Album?.Uri) {
      console.log(`${indent}Album: ${node.Name} (no album URI, skipping)`)
      return null
    }
    console.log(`${indent}Album: ${node.Name}`)

    const albumData = await apiGet(node.Uris.Album.Uri, creds)
    const album = albumData.Album

    const photosData = await apiGet(album.Uris.AlbumImages.Uri, creds)
    const photos: any[] = photosData.AlbumImage ?? []
    console.log(`${indent}  ${photos.length} photo(s)`)

    const photoRefs: SyncRef[] = []
    for (const photo of photos) {
      const ref = await syncPhoto(photo, indent)
      if (ref) photoRefs.push(ref)
    }

    const albumId = `smugmug-album-${album.AlbumKey}`
    await sanity.createOrReplace({
      _type: 'album',
      _id: albumId,
      title: album.Name,
      slug: {_type: 'slug', current: album.UrlPath.replace(/^\//, '') || album.AlbumKey},
      smugmugNodeId: node.NodeID,
      photographs: photoRefs,
    })
    console.log(`${indent}  Saved.`)
    return {_type: 'reference', _ref: albumId, _key: albumId}
  }

  async function syncChildren(childNodesUri: string, depth: number): Promise<SyncRef[]> {
    const indent = '  '.repeat(depth)
    const data = await apiGet(`${childNodesUri}?count=500`, creds)
    // SmugMug returns the list under "NodeList" or "Node" depending on context.
    const nodes: any[] = data.NodeList ?? data.Node ?? []
    const refs: SyncRef[] = []

    for (const node of nodes) {
      if (node.Type === 'Album') {
        const ref = await syncAlbumNode(node, indent)
        if (ref) refs.push(ref)
      } else if (node.Type === 'Folder') {
        console.log(`${indent}Folder: ${node.Name}`)
        const childRefs = node.Uris?.ChildNodes?.Uri
          ? await syncChildren(node.Uris.ChildNodes.Uri, depth + 1)
          : []

        const folderId = `smugmug-node-${node.NodeID}`
        await sanity.createOrReplace({
          _type: 'folder',
          _id: folderId,
          title: node.Name,
          slug: {_type: 'slug', current: node.UrlPath.replace(/^\//, '') || node.NodeID},
          smugmugNodeId: node.NodeID,
          children: childRefs,
        })
        console.log(`${indent}  Folder saved (${childRefs.length} children).`)
        refs.push({_type: 'reference', _ref: folderId, _key: folderId})
      }
      // 'Page' nodes are skipped
    }

    return refs
  }

  // ── Entry point ───────────────────────────────────────────────────────────

  console.log(`Fetching gallery tree for ${username}...`)
  const userData = await apiGet(`/api/v2/user/${username}`, creds)
  const rootNodeUri: string = userData.User.Uris.Node.Uri
  const rootNodeData = await apiGet(rootNodeUri, creds)
  const rootChildNodesUri: string = rootNodeData.Node.Uris.ChildNodes.Uri

  await syncChildren(rootChildNodesUri, 0)

  console.log('\nSync complete!')
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
