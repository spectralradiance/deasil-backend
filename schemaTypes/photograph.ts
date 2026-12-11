import {defineField, defineType} from 'sanity'

export default defineType({
  name: 'photograph',
  title: 'Photograph',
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
        source: 'name',
        maxLength: 96,
      },
    }),
    defineField({
      name: 'image',
      title: 'Image',
      type: 'image',
      options: {
        hotspot: true,
      },
    }),
    defineField({
      name: 'caption',
      title: 'Caption',
      type: 'text',
      rows: 3,
    }),
    defineField({
      name: 'species',
      title: 'Species',
      description: 'Set from Lightroom keywords under Organized > Species.',
      type: 'array',
      of: [{type: 'reference', to: {type: 'species'}}],
    }),
    defineField({
      name: 'location',
      title: 'Location',
      description: 'Set from the Lightroom keyword under Organized > Location.',
      type: 'reference',
      to: {type: 'location'},
    }),
    defineField({
      name: 'tags',
      title: 'Tags',
      description: 'Other keywords under Organized (Elements, Feature, Events...).',
      type: 'array',
      of: [{type: 'string'}],
      options: {layout: 'tags'},
    }),
    defineField({
      name: 'gps',
      title: 'GPS',
      type: 'geopoint',
    }),
    defineField({
      name: 'lightroomUuid',
      title: 'Lightroom UUID',
      type: 'string',
      readOnly: true,
    }),
    // Every level of the species group and location, e.g. animal, animal/bird,
    // animal/bird/corvids, so a page for any level can find its photos.
    defineField({
      name: 'speciesGroupSlugs',
      type: 'array',
      of: [{type: 'string'}],
      hidden: true,
    }),
    defineField({
      name: 'locationSlugs',
      type: 'array',
      of: [{type: 'string'}],
      hidden: true,
    }),
    defineField({
      name: 'shutterSpeed',
      title: 'Shutter Speed',
      type: 'string',
    }),
    defineField({
      name: 'aperture',
      title: 'Aperture',
      type: 'string',
    }),
    defineField({
      name: 'focalLength',
      title: 'Focal Length',
      type: 'number',
    }),
    defineField({
      name: 'cameraBody',
      title: 'Camera Body',
      type: 'string',
    }),
    defineField({
      name: 'cameraLens',
      title: 'Camera Lens',
      type: 'string',
    }),
    defineField({
      name: 'captureDateTime',
      title: 'Capture Date & Time',
      type: 'datetime',
    }),
    defineField({
      name: 'width',
      title: 'Width',
      type: 'number',
      hidden: true,
    }),
    defineField({
      name: 'height',
      title: 'Height',
      type: 'number',
      hidden: true,
    }),
    defineField({
      name: 'sourceUrl',
      title: 'Source URL',
      type: 'url',
      description: 'External image URL (e.g. from SmugMug)',
      hidden: true,
    }),
    defineField({
      name: 'notionId',
      title: 'Notion ID',
      type: 'string',
      hidden: true,
    }),
  ],
  preview: {
    select: {
      title: 'title',
      media: 'image',
    },
  },
})
