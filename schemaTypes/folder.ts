import {defineField, defineType} from 'sanity'

export default defineType({
  name: 'folder',
  title: 'Folder',
  type: 'document',
  fields: [
    defineField({
      name: 'title',
      title: 'Title',
      type: 'string',
    }),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: {
        source: 'title',
        maxLength: 96,
      },
    }),
    defineField({
      name: 'smugmugNodeId',
      title: 'SmugMug Node ID',
      type: 'string',
      hidden: true,
    }),
    defineField({
      name: 'children',
      title: 'Children',
      description: 'Sub-folders and albums nested within this folder',
      type: 'array',
      of: [{type: 'reference', to: [{type: 'folder'}, {type: 'album'}]}],
    }),
  ],
  preview: {
    select: {
      title: 'title',
    },
  },
})
