return {
	LrSdkVersion = 10.0,
	LrSdkMinimumVersion = 6.0,
	LrToolkitIdentifier = "org.deasil.publish",
	LrPluginName = "Deasil Publish",
	LrExportServiceProvider = {
		title = "Deasil (Sanity)",
		file = "PublishService.lua",
	},
	LrLibraryMenuItems = {
		{ title = "Copy galleries from SmugMug", file = "CopyFromSmugMug.lua" },
	},
	VERSION ={ major = 1, minor = 0, revision = 0 },
}
