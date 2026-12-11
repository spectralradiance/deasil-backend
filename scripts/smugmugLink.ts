/**
 * SmugMug → Lightroom link (Node.js)
 *
 * Gives every photograph that came from SmugMug its Lightroom UUID, so that
 * publishing it from the Deasil plugin updates it in place instead of making
 * a second copy. Reads the Lightroom catalog read-only: each photo published
 * through the SmugMug service has its SmugMug URL there, and the image key in
 * that URL (`/i-<key>`) is the end of the Sanity id `smugmug-photo-<key>`.
 *
 * Only sets `lightroomUuid` where it is missing; never changes one that is set.
 *
 * Usage:
 *   npm run smugmug-link                 dry run
 *   npm run smugmug-link -- --write      apply
 *   npm run smugmug-link -- <catalog.lrcat> [--write]
 */

import {createClient} from '@sanity/client'
import dotenv from 'dotenv'
import {DatabaseSync} from 'node:sqlite'

dotenv.config({quiet: true})

const DEFAULT_CATALOG = 'C:\\Users\\snowb\\Lightroom\\Lightroom Catalog-v13-3.lrcat'

const args = process.argv.slice(2)
const write = args.includes('--write')
const catalogPath = args.find((a) => !a.startsWith('--')) ?? process.env.LIGHTROOM_CATALOG ?? DEFAULT_CATALOG

const client = createClient({
  projectId: process.env.SANITY_PROJECT_ID ?? 'ijvdggci',
  dataset: process.env.SANITY_DATASET ?? 'production',
  apiVersion: '2024-01-01',
  useCdn: false,
  token: process.env.SANITY_TOKEN ?? process.env.SANITY_API_TOKEN,
})

function catalogKeys(): Map<string, Set<string>> {
  const db = new DatabaseSync(catalogPath, {readOnly: true})
  try {
    const rows = db
      .prepare(
        `select rp.url as url, i.id_global as uuid
         from AgRemotePhoto rp join Adobe_images i on i.id_local = rp.photo
         where rp.url like '%smugmug%'`,
      )
      .all() as {url: string; uuid: string}[]
    const byDoc = new Map<string, Set<string>>()
    for (const {url, uuid} of rows) {
      const key = url.match(/\/i-([A-Za-z0-9]+)/)?.[1]
      if (!key) continue
      const id = `smugmug-photo-${key}`
      byDoc.set(id, (byDoc.get(id) ?? new Set()).add(uuid))
    }
    return byDoc
  } finally {
    db.close()
  }
}

async function main() {
  const fromCatalog = catalogKeys()
  console.log(`${fromCatalog.size} SmugMug photos in ${catalogPath}`)

  const docs = await client.fetch<{_id: string; title?: string; lightroomUuid?: string}[]>(
    `*[_type == "photograph" && string::startsWith(_id, "smugmug-photo-")]{_id, title, lightroomUuid}`,
  )

  const toLink: {id: string; uuid: string}[] = []
  const ambiguous: string[] = []
  const conflicts: string[] = []
  const notInCatalog: string[] = []
  for (const d of docs) {
    const uuids = fromCatalog.get(d._id)
    if (!uuids) {
      notInCatalog.push(`${d._id} (${d.title ?? 'untitled'})`)
      continue
    }
    if (d.lightroomUuid) {
      if (!uuids.has(d.lightroomUuid)) conflicts.push(d._id)
      continue
    }
    if (uuids.size > 1) {
      ambiguous.push(d._id)
      continue
    }
    toLink.push({id: d._id, uuid: [...uuids][0]})
  }

  console.log(`  ${docs.length} SmugMug photographs in Sanity`)
  console.log(`  ${docs.length - toLink.length - notInCatalog.length - ambiguous.length} already linked`)
  console.log(`  ${toLink.length} to link`)
  if (ambiguous.length) console.log(`  ${ambiguous.length} skipped, more than one Lightroom photo: ${ambiguous.join(', ')}`)
  if (conflicts.length) console.log(`  ${conflicts.length} linked to a different photo than the catalog says: ${conflicts.join(', ')}`)
  if (notInCatalog.length) {
    console.log(`  ${notInCatalog.length} not published through SmugMug in this catalog (left alone):`)
    for (const n of notInCatalog) console.log(`    ${n}`)
  }

  if (!write) {
    console.log('\nDry run. Nothing was written. Add --write to apply.')
    return
  }
  if (!client.config().token) throw new Error('Set SANITY_TOKEN in .env to a write token.')
  const CHUNK = 100
  for (let i = 0; i < toLink.length; i += CHUNK) {
    const tx = client.transaction()
    for (const {id, uuid} of toLink.slice(i, i + CHUNK)) tx.patch(id, (p) => p.set({lightroomUuid: uuid}))
    await tx.commit()
    console.log(`  wrote ${Math.min(i + CHUNK, toLink.length)} / ${toLink.length}`)
  }
  console.log('Done.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
