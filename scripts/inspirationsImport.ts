/**
 * Inspirations import (Node.js)
 *
 * Creates one `inspiration` document per entry in data/inspirations.json (the list that
 * started life as the Media List in mcdev). Document ids come from the title, so running
 * it again only adds entries that are new to the file: a document that already exists is
 * never changed, and documents that are not in the file are left alone.
 *
 * With --drafts the new entries are created as drafts, which the site doesn't show until
 * they are published in Studio. An entry with only `title` and `addTags` names one that is
 * already published: with --drafts it gets a draft that adds those tags, to publish or discard.
 *
 * Usage:
 *   npm run inspirations-import                dry run: prints what would be created
 *   npm run inspirations-import -- --write     apply
 *   npm run inspirations-import -- <file.json> [--drafts] [--write]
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
  addTags?: string[]
}

const args = process.argv.slice(2)
const write = args.includes('--write')
const asDrafts = args.includes('--drafts')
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
  const all: Entry[] = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  const tagOnly = all.filter((e) => e.addTags)
  const entries = all.filter((e) => !e.addTags)

  const ids = entries.map((e) => inspirationId(e.title))
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i)
  if (dupes.length) throw new Error(`Titles that map to the same id: ${[...new Set(dupes)].join(', ')}`)

  // A draft counts as existing too, so a second --drafts run doesn't duplicate anything.
  const existing = new Set<string>(
    (
      await client.fetch<string[]>(`*[_type == "inspiration" && _id in $ids]._id`, {
        ids: ids.flatMap((id) => [id, `drafts.${id}`]),
      })
    ).map((id) => id.replace(/^drafts\./, '')),
  )
  const toCreate = entries.filter((e) => !existing.has(inspirationId(e.title)))

  console.log(
    `${entries.length} in ${jsonPath}, ${existing.size} already in Sanity, ${toCreate.length} to create${asDrafts ? ' as drafts' : ''}.`,
  )
  for (const e of toCreate) console.log(`  + ${e.year ?? '?'}  ${e.title}  (${(e.tags ?? []).join(', ')})`)

  // Tags for published entries: a draft of each that adds them, unless a draft already exists.
  const retag: Record<string, unknown>[] = []
  if (tagOnly.length && !asDrafts) console.log(`\nSkipping ${tagOnly.length} addTags entries: they need --drafts.`)
  if (tagOnly.length && asDrafts) {
    const tagIds = tagOnly.map((e) => inspirationId(e.title))
    const docs = await client.fetch<Record<string, unknown>[]>(
      `*[_id in $ids || _id in $drafts]`,
      {ids: tagIds, drafts: tagIds.map((id) => `drafts.${id}`)},
    )
    for (const e of tagOnly) {
      const id = inspirationId(e.title)
      const doc = docs.find((d) => d._id === id)
      if (!doc) console.log(`  ! ${e.title}: not published, skipped`)
      else if (docs.some((d) => d._id === `drafts.${id}`)) console.log(`  ! ${e.title}: already has a draft, skipped`)
      else {
        const tags = (doc.tags as string[] | undefined) ?? []
        const add = (e.addTags ?? []).filter((t) => !tags.includes(t))
        if (!add.length) continue
        const {_rev, _createdAt, _updatedAt, ...rest} = doc
        void _rev, void _createdAt, void _updatedAt
        retag.push({...rest, _id: `drafts.${id}`, tags: [...tags, ...add]})
        console.log(`  ~ ${e.title}: + ${add.join(', ')}`)
      }
    }
  }

  if (!write) {
    if (toCreate.length || retag.length) console.log('\nDry run. Pass --write to apply.')
    return
  }
  if (!toCreate.length && !retag.length) return

  const tx = client.transaction()
  for (const doc of retag) tx.createIfNotExists(doc as {_id: string; _type: string})
  for (const e of toCreate) {
    tx.createIfNotExists({
      _id: `${asDrafts ? 'drafts.' : ''}${inspirationId(e.title)}`,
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
  console.log(`Created ${toCreate.length}${retag.length ? `, retagged ${retag.length}` : ''}.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
