/**
 * Species enrich (Node.js)
 *
 * Fills in the reference data the species import couldn't:
 *
 *   - applies data/species-review.csv: a reviewed keyword is marked "reviewed"
 *     (so the site shows its data), and one with a corrected scientific name
 *     gets that taxon's name, rank, taxonomy, status and links from iNaturalist
 *   - gives any species still without a summary, or with one iNaturalist cut
 *     off mid-sentence ("…"), the Wikipedia summary for its article (from its
 *     Wikipedia link, scientific name or common name)
 *
 * Only the species name is sent to iNaturalist and Wikipedia. Never writes a
 * species `description` (that's yours, in Studio).
 *
 * Usage:
 *   npm run species-enrich                 dry run
 *   npm run species-enrich -- --write      apply
 */

import {createClient} from '@sanity/client'
import dotenv from 'dotenv'
import {readReview} from './speciesReview'

dotenv.config({quiet: true})

const write = process.argv.includes('--write')
const UA = 'deasil.org species pages (personal photography site)'
const RANKS = ['kingdom', 'phylum', 'class', 'order', 'family', 'genus', 'species']

const client = createClient({
  projectId: process.env.SANITY_PROJECT_ID ?? 'ijvdggci',
  dataset: process.env.SANITY_DATASET ?? 'production',
  apiVersion: '2024-01-01',
  useCdn: false,
  token: process.env.SANITY_TOKEN ?? process.env.SANITY_API_TOKEN,
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let lastInat = 0
async function inat(pathAndQuery: string) {
  const wait = 1100 - (Date.now() - lastInat) // iNaturalist asks for at most ~1 request a second
  if (wait > 0) await sleep(wait)
  lastInat = Date.now()
  const res = await fetch(`https://api.inaturalist.org/v1/${pathAndQuery}`, {
    headers: {'User-Agent': UA, Accept: 'application/json'},
  })
  if (!res.ok) throw new Error(`iNaturalist ${res.status} for ${pathAndQuery}`)
  return (await res.json()) as {results: Taxon[]}
}

type Taxon = {
  id: number
  name: string
  rank: string
  preferred_common_name?: string
  wikipedia_url?: string | null
  wikipedia_summary?: string | null
  conservation_status?: {status_name?: string} | null
  ancestors?: {rank: string; name: string}[]
}

async function taxonByName(name: string): Promise<Taxon | null> {
  const same = (r: Taxon) => r.name.toLowerCase() === name.toLowerCase()
  // The search endpoint sometimes misses an exact name that autocomplete finds (e.g. Dama dama).
  let hit = (await inat(`taxa?${new URLSearchParams({q: name, is_active: 'true', per_page: '10'})}`)).results.find(same)
  hit ??= (await inat(`taxa/autocomplete?${new URLSearchParams({q: name, per_page: '10'})}`)).results.find(same)
  if (!hit) return null
  const full = await inat(`taxa/${hit.id}`)
  return full.results[0] ?? hit
}

function stripHtml(s?: string | null) {
  return (s ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

type WikiSummary = {type?: string; extract?: string; content_urls?: {desktop?: {page?: string}}}

async function wikipedia(title: string): Promise<{summary: string; url: string} | null> {
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}?redirect=true`
  let res: Response
  for (let attempt = 0; ; attempt++) {
    await sleep(1000) // Wikipedia rate-limits bursts
    res = await fetch(url, {headers: {'User-Agent': UA, Accept: 'application/json'}})
    if (res.status !== 429 || attempt === 4) break
    await sleep(Number(res.headers.get('retry-after') ?? 0) * 1000 || 5000 * (attempt + 1))
  }
  if (!res.ok) {
    if (res.status !== 404) console.log(`  Wikipedia ${res.status} for ${title}`)
    return null
  }
  const page = (await res.json()) as WikiSummary
  if (page.type === 'disambiguation' || !page.extract) return null
  return {summary: page.extract.trim(), url: page.content_urls?.desktop?.page ?? ''}
}

type Species = {
  _id: string
  title: string
  keywordPath?: string
  scientificName?: string
  rank?: string
  matchStatus?: string
  wikipediaUrl?: string
  referenceSummary?: string
}

async function main() {
  const review = readReview()
  const species = await client.fetch<Species[]>(
    `*[_type == "species" && !(_id in path("drafts.**"))]{_id, title, keywordPath, scientificName, rank, matchStatus, wikipediaUrl, referenceSummary}`,
  )
  const patches = new Map<string, Record<string, unknown>>()
  const unset = new Map<string, string[]>()
  const set = (id: string, fields: Record<string, unknown>) =>
    patches.set(id, {...(patches.get(id) ?? {}), ...fields})
  const problems: string[] = []

  // ── Review ─────────────────────────────────────────────────────────────────
  let confirmed = 0
  let corrected = 0
  for (const s of species) {
    const row = s.keywordPath ? review.get(s.keywordPath) : undefined
    if (!row) continue
    if (!row.scientificName || row.scientificName === s.scientificName) {
      if (s.matchStatus !== 'reviewed') {
        set(s._id, {matchStatus: 'reviewed'})
        confirmed++
      }
      continue
    }
    const t = await taxonByName(row.scientificName)
    if (!t) {
      problems.push(`${s.title}: "${row.scientificName}" not found on iNaturalist`)
      continue
    }
    const taxonomy: Record<string, string> = {}
    for (const a of [...(t.ancestors ?? []), t]) if (RANKS.includes(a.rank)) taxonomy[a.rank] = a.name
    const summary = stripHtml(t.wikipedia_summary)
    set(s._id, {
      matchStatus: 'reviewed',
      scientificName: t.name,
      rank: t.rank,
      taxonomy,
      inaturalistId: t.id,
      inaturalistUrl: `https://www.inaturalist.org/taxa/${t.id}`,
      ...(t.conservation_status?.status_name ? {conservationStatus: t.conservation_status.status_name} : {}),
      ...(t.wikipedia_url ? {wikipediaUrl: t.wikipedia_url.replace(/ /g, '_')} : {}),
      ...(summary ? {referenceSummary: summary} : {}),
    })
    const gone = ['recordedInRegion']
    if (!t.conservation_status?.status_name) gone.push('conservationStatus')
    if (!t.wikipedia_url) gone.push('wikipediaUrl')
    if (!summary) gone.push('referenceSummary')
    unset.set(s._id, gone)
    // So the summary step below looks this taxon up, not the old one.
    s.scientificName = t.name
    s.wikipediaUrl = t.wikipedia_url ?? undefined
    s.referenceSummary = summary || undefined
    corrected++
    console.log(`  ${s.title}: ${row.scientificName} (${t.rank}${t.preferred_common_name ? `, ${t.preferred_common_name}` : ''})`)
  }

  // ── Summaries ──────────────────────────────────────────────────────────────
  let summaries = 0
  let completed = 0
  const cutOff = (t?: string) => !!t && /(…|\.\.\.)$/.test(t.trim())
  for (const s of species) {
    if (s.referenceSummary && !cutOff(s.referenceSummary)) continue
    const wasCutOff = !!s.referenceSummary
    const fromUrl = s.wikipediaUrl?.match(/\/wiki\/(.+)$/)?.[1]
    const binomial = s.scientificName?.split(' ').slice(0, 2).join(' ')
    const tries = [fromUrl && decodeURIComponent(fromUrl), s.scientificName, binomial, s.title].filter(
      (x, i, a): x is string => !!x && a.indexOf(x) === i,
    )
    let found: {summary: string; url: string} | null = null
    for (const t of tries) if ((found = await wikipedia(t))) break
    if (!found) {
      if (!wasCutOff) problems.push(`${s.title} (${s.scientificName}): no Wikipedia article found`)
      continue
    }
    set(s._id, {referenceSummary: found.summary, ...(found.url ? {wikipediaUrl: found.url} : {})})
    const u = unset.get(s._id)
    if (u) unset.set(s._id, u.filter((f) => f !== 'referenceSummary' && f !== 'wikipediaUrl'))
    if (wasCutOff) completed++
    else summaries++
  }

  console.log(`\n${species.length} species`)
  console.log(`  ${confirmed} matches confirmed`)
  console.log(`  ${corrected} matches corrected`)
  console.log(`  ${summaries} summaries added from Wikipedia`)
  console.log(`  ${completed} cut-off summaries replaced with Wikipedia's full intro`)
  for (const p of problems) console.log(`  ! ${p}`)

  if (!write) {
    console.log('\nDry run. Nothing was written. Add --write to apply.')
    return
  }
  if (!client.config().token) throw new Error('Set SANITY_TOKEN in .env to a write token.')
  const tx = client.transaction()
  for (const [id, fields] of patches) {
    const gone = unset.get(id) ?? []
    tx.patch(id, (p) => (gone.length ? p.set(fields).unset(gone) : p.set(fields)))
  }
  await tx.commit()
  console.log(`Wrote ${patches.size} species.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
