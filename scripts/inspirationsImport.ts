/**
 * Inspirations import (Node.js)
 *
 * Creates one `inspiration` document per entry in data/inspirations.json (the list that
 * started life as the Media List in mcdev). Document ids come from the title, so running
 * it again only adds entries that are new to the file: a document that already exists is
 * never changed, and documents that are not in the file are left alone.
 *
 * Usage:
 *   npm run inspirations-import                dry run: prints what would be created
 *   npm run inspirations-import -- --write     apply
 *   npm run inspirations-import -- <file.json> [--write]
 *
 * Required .env vars (only with --write):
 *   SANITY_TOKEN   write token from manage.sanity.io → API → Tokens
 */

import {createClient} from '@sanity/client'
import dotenv from 'dotenv'
import fs from 'fs'
import {slugify} from './keywordIds'

dotenv.config()

type Entry = {
  title: string
  creator?: string
  year?: number
  tags?: string[]
  url?: string
  preview?: 'wikipedia' | 'bandcamp' | 'none'
  wikipediaTitle?: string
  bandcampAlbumId?: string
  note?: string
}

const args = process.argv.slice(2)
const write = args.includes('--write')
const jsonPath = args.find((a) => !a.startsWith('--')) ?? 'data/inspirations.json'

const client = createClient({
  projectId: process.env.SANITY_PROJECT_ID ?? 'ijvdggci',
  dataset: process.env.SANITY_DATASET ?? 'production',
  apiVersion: '2024-01-01',
  useCdn: false,
  token: process.env.SANITY_TOKEN ?? process.env.SANITY_API_TOKEN,
})

const inspirationId = (title: string) => `inspiration-${slugify(title)}`

async function main() {
  const entries: Entry[] = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))

  const ids = entries.map((e) => inspirationId(e.title))
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i)
  if (dupes.length) throw new Error(`Titles that map to the same id: ${[...new Set(dupes)].join(', ')}`)

  const existing = new Set<string>(
    await client.fetch(`*[_type == "inspiration" && _id in $ids]._id`, {ids}),
  )
  const toCreate = entries.filter((e) => !existing.has(inspirationId(e.title)))

  console.log(`${entries.length} in ${jsonPath}, ${existing.size} already in Sanity, ${toCreate.length} to create.`)
  for (const e of toCreate) console.log(`  + ${e.year ?? '?'}  ${e.title}  (${(e.tags ?? []).join(', ')})`)

  if (!write) {
    if (toCreate.length) console.log('\nDry run. Pass --write to create them.')
    return
  }
  if (!toCreate.length) return

  const tx = client.transaction()
  for (const e of toCreate) {
    tx.createIfNotExists({
      _id: inspirationId(e.title),
      _type: 'inspiration',
      title: e.title,
      creator: e.creator,
      year: e.year,
      tags: e.tags ?? [],
      url: e.url,
      preview: e.preview ?? 'wikipedia',
      ...(e.wikipediaTitle ? {wikipediaTitle: e.wikipediaTitle} : {}),
      ...(e.bandcampAlbumId ? {bandcampAlbumId: e.bandcampAlbumId} : {}),
      ...(e.note ? {note: e.note} : {}),
    })
  }
  await tx.commit()
  console.log(`Created ${toCreate.length}.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
