--[[
Library > Plug-in Extras > Copy galleries from SmugMug

Recreates the SmugMug publish service's sets and collections, with the same
names and nesting, in the Deasil publish service, and adds the same photos.
Nothing is uploaded until you press Publish; the SmugMug service is left as it
is. Running it again only adds what's missing.

The names matter: a Deasil collection whose name matches an album in the same
folder on deasil.org publishes into that album, so the galleries carry over.
Photos that came from SmugMug are matched by Lightroom UUID (set by
`npm run smugmug-link`) and updated in place, not duplicated.
--]]

local LrApplication = import "LrApplication"
local LrDialogs = import "LrDialogs"
local LrTasks = import "LrTasks"

local function isSmugMug(service)
	return string.find(string.lower(service:getPluginId() or ""), "smugmug", 1, true) ~= nil
end

local function findServices(catalog)
	local smug, deasil = {}, {}
	for _, s in ipairs(catalog:getPublishServices()) do
		if s:getPluginId() == _PLUGIN.id then
			deasil[#deasil + 1] = s
		elseif isSmugMug(s) then
			smug[#smug + 1] = s
		end
	end
	return smug, deasil
end

-- Count what's in the source tree.
local function survey(node, stats)
	for _, set in ipairs(node:getChildCollectionSets()) do
		stats.sets = stats.sets + 1
		survey(set, stats)
	end
	for _, c in ipairs(node:getChildCollections()) do
		stats.collections = stats.collections + 1
		if c:isSmartCollection() then
			stats.smart = stats.smart + 1
		else
			stats.placements = stats.placements + #c:getPhotos()
		end
	end
end

-- Pass 1: create the sets and collections (returns existing ones of the same name).
local function createTree(target, src, dstParent)
	for _, set in ipairs(src:getChildCollectionSets()) do
		local dst = target:createPublishedCollectionSet(set:getName(), dstParent, true)
		createTree(target, set, dst)
	end
	for _, c in ipairs(src:getChildCollections()) do
		if c:isSmartCollection() then
			target:createPublishedSmartCollection(c:getName(), c:getSearchDescription(), dstParent, true)
		else
			target:createPublishedCollection(c:getName(), dstParent, true)
		end
	end
end

-- Pass 2: add the photos. Collections made in pass 1 are only usable once its
-- write has finished, so they are looked up again here by name.
local function addPhotos(target, src, dstParent, stats)
	for _, set in ipairs(src:getChildCollectionSets()) do
		local dst = target:createPublishedCollectionSet(set:getName(), dstParent, true)
		addPhotos(target, set, dst, stats)
	end
	for _, c in ipairs(src:getChildCollections()) do
		if not c:isSmartCollection() then
			local dst = target:createPublishedCollection(c:getName(), dstParent, true)
			local have = {}
			for _, p in ipairs(dst:getPhotos()) do
				have[p.localIdentifier] = true
			end
			local add = {}
			for _, p in ipairs(c:getPhotos()) do
				if not have[p.localIdentifier] then
					add[#add + 1] = p
				end
			end
			if #add > 0 then
				dst:addPhotos(add)
				stats.added = stats.added + #add
			end
		end
	end
end

LrTasks.startAsyncTask(function()
	local catalog = LrApplication.activeCatalog()
	local smug, deasil = findServices(catalog)
	if #smug == 0 then
		LrDialogs.message("Copy galleries from SmugMug", "No SmugMug publish service found in this catalog.", "info")
		return
	end
	if #deasil == 0 then
		LrDialogs.message("Copy galleries from SmugMug",
			"Set up the Deasil (Sanity) publish service first.", "info")
		return
	end
	if #smug > 1 or #deasil > 1 then
		LrDialogs.message("Copy galleries from SmugMug",
			"This catalog has more than one SmugMug or Deasil publish service. Keep one of each and try again.", "info")
		return
	end
	local source, target = smug[1], deasil[1]

	local stats = { sets = 0, collections = 0, smart = 0, placements = 0, added = 0 }
	survey(source, stats)
	local answer = LrDialogs.confirm(
		string.format("Copy %d sets and %d collections from \"%s\" to \"%s\"?",
			stats.sets, stats.collections, source:getName(), target:getName()),
		string.format("%d photo placements will be marked to publish. Nothing is uploaded until you press Publish, "
			.. "and the SmugMug service is not changed.%s",
			stats.placements,
			stats.smart > 0 and string.format(" %d smart collections are copied with their rules.", stats.smart) or ""),
		"Copy", "Cancel")
	if answer ~= "ok" then
		return
	end

	catalog:withWriteAccessDo("Copy galleries from SmugMug", function()
		createTree(target, source, nil)
	end, { timeout = 60 })
	catalog:withWriteAccessDo("Add photos to copied galleries", function()
		addPhotos(target, source, nil, stats)
	end, { timeout = 60 })

	LrDialogs.message("Copy galleries from SmugMug",
		string.format("Done: %d photo placements added to \"%s\". Check the tree, then press Publish.",
			stats.added, target:getName()), "info")
end)
