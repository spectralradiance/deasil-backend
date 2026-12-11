import {defineField, defineType} from 'sanity'

// One document per place keyword in Lightroom (Organized > Location > Region > Place > ...).
// slug.current is the whole path, e.g. "cascadia/columbia-river-gorge/dog-mountain".
export default defineType({
  name: 'location',
  title: 'Location',
  type: 'document',
  fields: [
    defineField({name: 'title', title: 'Name', type: 'string'}),
    defineField({name: 'slug', title: 'Slug', type: 'slug', options: {source: 'title', maxLength: 200}}),
    defineField({name: 'description', title: 'Description', type: 'blockContent'}),
    defineField({name: 'keywordPath', title: 'Lightroom keyword path', type: 'string', readOnly: true}),
    defineField({
      name: 'parentSlug',
      title: 'Parent slug',
      type: 'string',
      readOnly: true,
    }),
  ],
  preview: {
    select: {title: 'title', subtitle: 'slug.current'},
  },
})
