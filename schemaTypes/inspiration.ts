import {defineField, defineType} from 'sanity'

// One document per film, show, game, book or album on the site's /inspirations page.
// `npm run inspirations-import` creates the starting set from data/inspirations.json
// and never changes a document that already exists, so edits made here are kept.
export default defineType({
  name: 'inspiration',
  title: 'Inspiration',
  type: 'document',
  fields: [
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'creator',
      title: 'Creator',
      description: 'Director, studio, author or artist.',
      type: 'string',
    }),
    defineField({
      name: 'year',
      title: 'Year',
      type: 'number',
      validation: (rule) => rule.integer(),
    }),
    defineField({
      name: 'tags',
      title: 'Tags',
      description:
        'Lower case. The kind comes first (film, tv, anime, game, book, music), then anything narrower (ps2, metal, poetry, nostalgia...).',
      type: 'array',
      of: [{type: 'string'}],
      options: {layout: 'tags'},
    }),
    defineField({
      name: 'url',
      title: 'Link',
      type: 'url',
      validation: (rule) => rule.uri({scheme: ['http', 'https']}),
    }),
    defineField({
      name: 'preview',
      title: 'Preview',
      description: 'What opens when the title is clicked on the site.',
      type: 'string',
      options: {
        list: [
          {title: 'Wikipedia summary', value: 'wikipedia'},
          {title: 'Bandcamp player', value: 'bandcamp'},
          {title: 'None: the title just links out', value: 'none'},
        ],
        layout: 'radio',
      },
      initialValue: 'wikipedia',
    }),
    defineField({
      name: 'wikipediaTitle',
      title: 'Wikipedia article',
      description:
        'Only needed when the Link is not a Wikipedia article and the title alone would find the wrong one, e.g. "Fez (video game)".',
      type: 'string',
      hidden: ({parent}) => parent?.preview !== 'wikipedia',
    }),
    defineField({
      name: 'bandcampAlbumId',
      title: 'Bandcamp album id',
      description: 'The number after "album=" in the album\'s Share/Embed code.',
      type: 'string',
      hidden: ({parent}) => parent?.preview !== 'bandcamp',
    }),
    defineField({
      name: 'note',
      title: 'Note',
      description: 'Your own words on why it matters. Shown above the preview when set.',
      type: 'text',
      rows: 4,
    }),
  ],
  orderings: [
    {title: 'Year', name: 'yearAsc', by: [{field: 'year', direction: 'asc'}]},
    {title: 'Title', name: 'titleAsc', by: [{field: 'title', direction: 'asc'}]},
  ],
  preview: {
    select: {title: 'title', creator: 'creator', year: 'year', tags: 'tags'},
    prepare: ({title, creator, year, tags}) => ({
      title,
      subtitle: [year, creator, tags?.join(', ')].filter(Boolean).join(' · '),
    }),
  },
})
