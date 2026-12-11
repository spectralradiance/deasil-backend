# Deasil Publish (Lightroom Classic → Sanity)

A publish service that sends photos straight from Lightroom to the Sanity
dataset behind deasil.org. No SmugMug in between.

## Install

1. Lightroom: File → Plug-in Manager → Add → choose `DeasilPublish.lrplugin`.
2. In the Library module's Publish Services panel, set up "Deasil (Sanity)":
   - **Write token**: make one at manage.sanity.io → project → API → Tokens
     (Editor). It is stored in the catalog.
   - **File Settings**: JPEG, sRGB. Around 3000 px on the long edge at quality 85
     is plenty; the site asks Sanity for smaller sizes as it needs them.
   - **Metadata**: pick "Remove Location Info" unless you want GPS inside the
     file itself. The separate "Publish GPS coordinates" box controls whether
     coordinates are stored on the photograph document.
3. Drag photos into the "deasil.org" collection, or make a smart collection in
   the service with the rule Keywords → contains → `Publish`. Press Publish.

## What a publish does

- Uploads the JPEG as a Sanity image asset.
- Creates or updates the photograph, keyed by the photo's Lightroom UUID. A
  photograph already in Sanity with that UUID (one that came from SmugMug and
  was linked by `npm run species-import`) is updated in place.
- Reads the keywords under `Organized`:
  - `Species > … > <species>` → a `species` document and a link to it. A group
    keyword on its own (e.g. `Bird`) files the photo under that group only.
    The species' first synonym is used as its scientific name if it has none.
  - `Location > Region > Place …` → `location` documents for the place and each
    parent, and a link to the place.
  - Anything else (Elements, Feature, Events…) → `tags`. `Publish` is ignored.
- Title: Lightroom's title, else the species name, else the existing title.

Changing a published photo's title, caption, keywords, GPS or capture date marks
it Modified. Removing it from the collection deletes the photograph document
(take it out of any album in Studio first).

Species and location descriptions are written in Studio and never overwritten.

## Reference data

`npm run species-import` (dry run; add `-- --write` to apply) loads scientific
names, taxonomy, links and Wikipedia summaries from the photo-archive project's
`reports/species.json`. Run it again whenever that file is regenerated.

`Keywords.lua` and `scripts/keywordIds.ts` hold the same id and slug rules and
must change together.
