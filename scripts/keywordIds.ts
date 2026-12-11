/**
 * How Lightroom keywords become Sanity ids and slugs.
 *
 * The Lightroom publish plugin (lightroom/DeasilPublish.lrplugin/Keywords.lua)
 * implements exactly the same rules in Lua. Change both together, or the plugin
 * and the import will create two documents for one keyword.
 *
 *   slugify       lower-case; apostrophes dropped; every other run of characters
 *                 that isn't a-z or 0-9 becomes one "-"; no leading/trailing "-"
 *   species id    "species-" + slugify(leaf name without " (non-native)")
 *   location id   "location-" + the slug of each level joined by "--"
 *   location slug the slug of each level joined by "/"
 */

export const SEP = ' > '

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Display name: no "(non-native)" / "(Location)" suffix, no "!! " sort prefix. */
export function cleanName(name: string): string {
  return name
    .replace(/\s*\((non-native|Location)\)\s*$/i, '')
    .replace(/^[!\s]+/, '')
    .trim()
}

export function isNonNative(name: string): boolean {
  return /\(non-native\)\s*$/i.test(name)
}

export function speciesId(leaf: string): string {
  return `species-${slugify(cleanName(leaf))}`
}

export function locationId(parts: string[]): string {
  return `location-${parts.map((p) => slugify(cleanName(p))).join('--')}`
}

/** ["Animal", "Bird", "Corvids"] → ["animal", "animal/bird", "animal/bird/corvids"] */
export function cumulativeSlugs(parts: string[]): string[] {
  const out: string[] = []
  parts.forEach((p, i) => {
    const s = slugify(cleanName(p))
    out.push(i === 0 ? s : `${out[i - 1]}/${s}`)
  })
  return out
}
