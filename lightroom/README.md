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
3. Set up galleries (below), add photos, and press Publish.

## Galleries

The publish service's own tree is the site's gallery tree, as it was with
SmugMug: a published collection is an album, a collection set is a folder (up to
three deep).

- A collection whose name matches an existing album in the same folder **is**
  that album. To keep publishing into today's galleries, recreate their names
  exactly: a set `Animals` holding collections `Birds`, `Bugs`, `Mammal`…;
  a set `Plants & Fungi` holding `Ferns`, `Trees`…; a set `Environment`
  holding `Forest`, `Sky`…
- A name that matches nothing creates a new album or folder. The photos page
  lists only the folders Animals, Plants & Fungi and Environment, so a new
  top-level set needs adding to `FOLDER_ORDER` in the site's `photography/page.tsx`.
- Smart collections work too, e.g. Keywords → contains → `Bird`.
- The default "deasil.org" collection is not a gallery. Photos published from
  it appear only under their species and places. A smart collection there with
  Keywords → contains → `Publish` sends everything you've marked.
- A new photo goes at the end of its album. Reorder in Studio.

## Moving off SmugMug

1. `npm run smugmug-link` (dry run, then `-- --write`) gives every photograph
   that came from SmugMug its Lightroom UUID, read from the catalog
   (read-only). Publishing then updates those photographs instead of making
   copies. Run it again if you publish more to SmugMug in the meantime.
2. Library → Plug-in Extras → **Copy galleries from SmugMug** recreates the
   SmugMug service's sets and collections, same names and nesting, in the
   Deasil service and adds the same photos. Nothing uploads yet, and the
   SmugMug service isn't touched. Running it again only adds what's missing.
3. Press Publish on the Deasil service. Each photo is uploaded to Sanity and
   lands in its existing gallery; photos that never reached the site are added
   at the end of their gallery.
4. Once the site looks right, the SmugMug service can go. Photos keep their
   SmugMug link (and the site's "Buy print" button) until that is removed.

## What a publish does

- Uploads the JPEG as a Sanity image asset.
- Adds the photograph to its collection's album, if it isn't there already.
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
it Modified.

Removing a photo from a collection takes it out of that gallery; the photograph
itself is deleted only once no gallery lists it. Renaming a collection renames
its gallery (the address stays). Deleting a collection deletes the gallery but
not its photographs.

Species and location descriptions are written in Studio and never overwritten.

## Reference data

`npm run species-import` (dry run; add `-- --write` to apply) loads scientific
names, taxonomy, links and Wikipedia summaries from the photo-archive project's
`reports/species.json`. Run it again whenever that file is regenerated.

`npm run species-enrich` (same dry run / `-- --write`) then applies
`data/species-review.csv`, where uncertain iNaturalist matches are confirmed
or corrected, and adds Wikipedia summaries the import didn't have. Species in
that file keep their reviewed data when the import runs again.

Publishing writes a log to `Documents\LrClassicLogs\DeasilPublish.log`.

`Keywords.lua` and `scripts/keywordIds.ts` hold the same id and slug rules and
must change together.
