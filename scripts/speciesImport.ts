/**
 * Species import (Node.js)
 *
 * Reads species.json from the photo-archive project (`phototriage species list`)
 * and brings Sanity up to date with it:
 *
 *   - one `species` document per species keyword, with its reference data
 *     (scientific name, taxonomy, iNaturalist/Wikipedia links, summary)
 *   - one `location` document per place, and per parent of a place
 *   - photographs already in Sanity (matched by their SmugMug image key) get
 *     their Lightroom UUID, species and location, so species pages have photos
 *     before anything is republished from Lightroom
 *
 * It never writes a species or location `description`, and never changes a
 * title or slug that already exists. Species listed in data/species-review.csv
 * keep the reference data `npm run species-enrich` gave them.
 *
 * Usage:
 *   npm run species-import                  dry run: prints what would change
 *   npm run species-import -- --write       apply
 *   npm run species-import -- <species.json> [--write]
 *
 * Required .env vars (only with --write):
 *   SANITY_TOKEN   write token from manage.sanity.io → API → Tokens
 */

import {createClient} from '@sanity/client'
import dotenv from 'dotenv'
import fs from 'fs'
import {
  SEP,
  cleanName,
  cumulativeSlugs,
  isNonNative,
  locationId,
  slugify,
  speciesId,
} from './keywordIds'
import {readReview} from './speciesReview'

dotenv.config()

const DEFAULT_JSON = 'C:\\Users\\snowb\\programs\\analyze-photos\\reports\\species.json'

type SpeciesPhoto = {
  uuid: string
  location_path: string
  smugmug_url: string
}

type SpeciesEntry = {
  keyword: string
  keyword_path: string
  scientific_name: string
  rank: string
  taxonomy: Record<string, string>
  description: string
  wikipedia_url: string
  inaturalist_url: string
  inaturalist_id: number | null
  conservation_status: string
  match: string
  recorded_in_region: boolean
  photos: SpeciesPhoto[]
}

type Mutation = Record<string, unknown>

const args = process.argv.slice(2)
const write = args.includes('--write')
const jsonPath = args.find((a) => !a.startsWith('--')) ?? process.env.SPECIES_JSON ?? DEFAULT_JSON

const client = createClient({
  projectId: process.env.SANITY_PROJECT_ID ?? 'ijvdggci',
  dataset: process.env.SANITY_DATASET ?? 'production',
  apiVersion: '2024-01-01',
  useCdn: false,
  token: process.env.SANITY_TOKEN ?? process.env.SANITY_API_TOKEN,
})

/** Drop empty values so a patch never stores "" or null. */
function compact(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== '' && v !== null && v !== undefined),
  )
}

function ref(id: string) {
  return {_type: 'reference', _ref: id, _key: id}
}

async function main() {
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as {species: SpeciesEntry[]}
  const entries = data.species
  console.log(`${entries.length} species in ${jsonPath}`)

  const mutations: Mutation[] = []

  // ── Species ────────────────────────────────────────────────────────────────
  const review = readReview()
  let reviewedKept = 0
  const seenIds = new Map<string, string>()
  for (const e of entries) {
    const parts = e.keyword_path.split(SEP)
    const leaf = parts[parts.length - 1]
    const groups = parts.slice(0, -1)
    const id = speciesId(leaf)
    const clash = seenIds.get(id)
    if (clash) throw new Error(`Two species keywords share the id ${id}: ${clash} and ${e.keyword_path}`)
    seenIds.set(id, e.keyword_path)

    mutations.push({
      createIfNotExists: {
        _id: id,
        _type: 'species',
        title: cleanName(leaf),
        slug: {_type: 'slug', current: slugify(cleanName(leaf))},
      },
    })
    const structure = {
      keywordPath: e.keyword_path,
      groupPath: groups.map(cleanName),
      groupSlugs: cumulativeSlugs(groups),
      nonNative: isNonNative(leaf),
    }
    if (review.has(e.keyword_path)) {
      // Reviewed: species-enrich owns its reference data.
      mutations.push({patch: {id, set: structure}})
      reviewedKept++
      continue
    }
    mutations.push({
      patch: {
        id,
        set: compact({
          ...structure,
          scientificName: e.scientific_name,
          matchStatus: e.match,
          rank: e.rank,
          taxonomy: compact(e.taxonomy ?? {}),
          conservationStatus: e.conservation_status,
          recordedInRegion: e.recorded_in_region,
          inaturalistId: e.inaturalist_id,
          inaturalistUrl: e.inaturalist_url,
          wikipediaUrl: e.wikipedia_url?.replace(/ /g, '_'),
          referenceSummary: e.description,
        }),
      },
    })
  }

  // ── Locations (each place and every parent of it) ──────────────────────────
  const locations = new Map<string, string[]>()
  for (const e of entries) {
    for (const p of e.photos) {
      if (!p.location_path) continue
      const parts = p.location_path.split(SEP)
      for (let i = 1; i <= parts.length; i++) {
        const prefix = parts.slice(0, i)
        locations.set(locationId(prefix), prefix)
      }
    }
  }
  for (const [id, parts] of locations) {
    const slugs = cumulativeSlugs(parts)
    mutations.push({
      createIfNotExists: {
        _id: id,
        _type: 'location',
        title: cleanName(parts[parts.length - 1]),
        slug: {_type: 'slug', current: slugs[slugs.length - 1]},
      },
    })
    mutations.push({
      patch: {
        id,
        set: compact({
          keywordPath: parts.join(SEP),
          parentSlug: slugs.length > 1 ? slugs[slugs.length - 2] : undefined,
        }),
      },
    })
  }

  // ── Photographs already in Sanity ──────────────────────────────────────────
  type PhotoInfo = {uuid: string; species: Set<string>; groups: Set<string>; location: string[] | null}
  const byDocId = new Map<string, PhotoInfo>()
  for (const e of entries) {
    const parts = e.keyword_path.split(SEP)
    for (const p of e.photos) {
      const key = p.smugmug_url.match(/\/i-([A-Za-z0-9]+)/)?.[1]
      if (!key) continue
      const docId = `smugmug-photo-${key}`
      const info = byDocId.get(docId) ?? {uuid: p.uuid, species: new Set(), groups: new Set(), location: null}
      info.species.add(speciesId(parts[parts.length - 1]))
      cumulativeSlugs(parts.slice(0, -1)).forEach((s) => info.groups.add(s))
      if (p.location_path) info.location = p.location_path.split(SEP)
      byDocId.set(docId, info)
    }
  }

  const existing = new Set(await client.fetch<string[]>(`*[_type == "photograph"]._id`))
  const missing: string[] = []
  let linked = 0
  for (const [docId, info] of byDocId) {
    if (!existing.has(docId)) {
      missing.push(docId)
      continue
    }
    linked++
    mutations.push({
      patch: {
        id: docId,
        set: compact({
          lightroomUuid: info.uuid,
          species: [...info.species].map(ref),
          speciesGroupSlugs: [...info.groups],
          location: info.location ? {_type: 'reference', _ref: locationId(info.location)} : undefined,
          locationSlugs: info.location ? cumulativeSlugs(info.location) : undefined,
        }),
      },
    })
  }

  // ── Species whose keyword is gone or became a group ────────────────────────
  // A species document no longer in species.json is deleted, unless someone has
  // written a description for it. Photos that pointed at it lose that link; if
  // the keyword is now a group (e.g. "Moss" got child species), they are filed
  // under that group instead.
  type Stale = {
    _id: string
    title: string
    keywordPath?: string
    hasDescription: boolean
    photos: {_id: string; speciesGroupSlugs?: string[]}[]
  }
  const stale = await client.fetch<Stale[]>(
    `*[_type == "species" && !(_id in $ids) && !(_id in path("drafts.**"))]{
      _id, title, keywordPath, "hasDescription": defined(description),
      "photos": *[_type == "photograph" && references(^._id)]{_id, speciesGroupSlugs}
    }`,
    {ids: [...seenIds.keys()]},
  )
  const allPaths = entries.map((e) => e.keyword_path)
  const kept: Stale[] = []
  for (const s of stale) {
    const isGroup = !!s.keywordPath && allPaths.some((p) => p.startsWith(s.keywordPath + SEP))
    const groupSlugs = isGroup ? cumulativeSlugs(s.keywordPath!.split(SEP)) : []
    for (const p of s.photos) {
      mutations.push({
        patch: {
          id: p._id,
          unset: [`species[_ref == "${s._id}"]`],
          ...(groupSlugs.length
            ? {set: {speciesGroupSlugs: [...new Set([...(p.speciesGroupSlugs ?? []), ...groupSlugs])]}}
            : {}),
        },
      })
    }
    if (s.hasDescription) kept.push(s)
    else mutations.push({delete: {id: s._id}})
  }

  console.log(`  ${seenIds.size} species documents`)
  console.log(`  ${locations.size} location documents`)
  console.log(`  ${linked} photographs already in Sanity to link to their species`)
  if (missing.length) {
    console.log(`  ${missing.length} published photos in species.json aren't in Sanity (skipped):`)
    console.log(`    ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', …' : ''}`)
  }
  console.log(`  ${reviewedKept} reviewed species: reference data left as species-enrich set it`)
  console.log(`  ${entries.filter((e) => e.match === 'check' && !review.has(e.keyword_path)).length} species still marked "check" (not in data/species-review.csv)`)
  if (stale.length) {
    console.log(`  ${stale.length - kept.length} species no longer in Lightroom to delete:`)
    for (const s of stale.filter((x) => !kept.includes(x)))
      console.log(`    ${s.keywordPath ?? s.title} (${s.photos.length} photos unlinked)`)
  }
  for (const s of kept)
    console.log(`  kept ${s.keywordPath ?? s.title}: not in Lightroom any more, but it has a description`)

  if (!write) {
    console.log('\nDry run. Nothing was written. Add --write to apply.')
    return
  }
  if (!client.config().token) throw new Error('Set SANITY_TOKEN in .env to a write token.')

  const CHUNK = 100
  for (let i = 0; i < mutations.length; i += CHUNK) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await client.mutate(mutations.slice(i, i + CHUNK) as any)
    console.log(`  wrote ${Math.min(i + CHUNK, mutations.length)} / ${mutations.length}`)
  }
  console.log('Done.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
