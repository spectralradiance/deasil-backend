import {defineCliConfig} from 'sanity/cli'

export default defineCliConfig({
  api: {
    projectId: 'ijvdggci',
    dataset: 'production'
  },
  studioHost: 'deasil',
  deployment: {
    /**
     * Enable auto-updates for studios.
     * Learn more at https://www.sanity.io/docs/cli#auto-updates
     */
    autoUpdates: true,
  },
  project: {
    basePath: '/studio',
  },
  vite: (config) => config,
})

