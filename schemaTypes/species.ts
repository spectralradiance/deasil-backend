import {defineField, defineType} from 'sanity'

// One document per species keyword in Lightroom (Organized > Species > ... > <species>).
// The Lightroom publish plugin creates a stub; `npm run species-import` fills in the
// reference data. Neither ever writes `description`, which is yours.
export default defineType({
  name: 'species',
  title: 'Species',
  type: 'document',
  groups: [
    {name: 'writing', title: 'Writing', default: true},
    {name: 'reference', title: 'Reference data'},
  ],
  fields: [
    defineField({name: 'title', title: 'Common name', type: 'string', group: 'writing'}),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: {source: 'title', maxLength: 96},
      group: 'writing',
    }),
    defineField({
      name: 'description',
      title: 'Description',
      description: 'Your own words. Never touched by the import or by Lightroom.',
      type: 'blockContent',
      group: 'writing',
    }),
    defineField({name: 'scientificName', title: 'Scientific name', type: 'string', group: 'reference'}),
    defineField({
      name: 'matchStatus',
      title: 'Match',
      description: '"check" means the iNaturalist match has not been reviewed; the site hides the reference data until it is.',
      type: 'string',
      options: {list: ['exact', 'override', 'check']},
      group: 'reference',
    }),
    defineField({name: 'rank', title: 'Rank', type: 'string', group: 'reference'}),
    defineField({name: 'nonNative', title: 'Non-native', type: 'boolean', group: 'reference'}),
    defineField({
      name: 'keywordPath',
      title: 'Lightroom keyword path',
      type: 'string',
      readOnly: true,
      group: 'reference',
    }),
    defineField({
      name: 'groupPath',
      title: 'Group path',
      description: 'The keyword levels above the species, e.g. Animal, Bird, Corvids.',
      type: 'array',
      of: [{type: 'string'}],
      readOnly: true,
      group: 'reference',
    }),
    defineField({
      name: 'groupSlugs',
      title: 'Group slugs',
      type: 'array',
      of: [{type: 'string'}],
      hidden: true,
    }),
    defineField({
      name: 'taxonomy',
      title: 'Taxonomy',
      type: 'object',
      group: 'reference',
      fields: ['kingdom', 'phylum', 'class', 'order', 'family', 'genus', 'species'].map((name) =>
        defineField({name, type: 'string'}),
      ),
    }),
    defineField({name: 'conservationStatus', title: 'Conservation status', type: 'string', group: 'reference'}),
    defineField({name: 'recordedInRegion', title: 'Recorded in my regions (iNaturalist)', type: 'boolean', group: 'reference'}),
    defineField({name: 'inaturalistId', title: 'iNaturalist taxon id', type: 'number', group: 'reference'}),
    defineField({name: 'inaturalistUrl', title: 'iNaturalist', type: 'url', group: 'reference'}),
    defineField({name: 'wikipediaUrl', title: 'Wikipedia', type: 'url', group: 'reference'}),
    defineField({
      name: 'referenceSummary',
      title: 'Wikipedia summary',
      description: 'Imported (CC BY-SA). Shown with attribution when you have not written a description.',
      type: 'text',
      rows: 5,
      group: 'reference',
    }),
  ],
  preview: {
    select: {title: 'title', subtitle: 'scientificName'},
  },
})
