import fs from 'fs'
import path from 'path'

export const REVIEW_CSV = path.join(__dirname, '..', 'data', 'species-review.csv')

export type ReviewRow = {keywordPath: string; scientificName: string; note: string}

/** data/species-review.csv: keyword_path,scientific_name,note (no quoting; # lines are comments). */
export function readReview(file = REVIEW_CSV): Map<string, ReviewRow> {
  const rows = new Map<string, ReviewRow>()
  if (!fs.existsSync(file)) return rows
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  for (const line of lines.slice(1)) {
    if (!line.trim() || line.startsWith('#')) continue
    const [keywordPath, scientificName = '', ...rest] = line.split(',')
    rows.set(keywordPath.trim(), {
      keywordPath: keywordPath.trim(),
      scientificName: scientificName.trim(),
      note: rest.join(',').trim(),
    })
  }
  return rows
}
