--[[
Publish service: Lightroom -> Sanity, for deasil.org.

For each photo in a published collection it
  1. uploads the rendered JPEG to Sanity as an image asset,
  2. makes sure a species document exists for each species keyword, and a
     location document for the place and each of its parents,
  3. creates or updates the photograph document: image, title, caption, camera
     data, species, location, tags,
  4. adds the photograph to the gallery its published collection stands for.

Galleries mirror the publish service's own tree: a published collection is an
album, a collection set is a folder. A collection whose name matches an existing
album in the same folder (for example Animals > Birds, from the SmugMug days)
is that album; otherwise a new one is created. The default collection is not a
gallery: its photos appear only under their species and places.

The photo's Lightroom UUID is the key. A photograph already in Sanity with that
UUID (for example one imported from SmugMug and linked by the species import) is
updated in place, so it keeps its albums and its address on the site.

Species and location descriptions are written in Sanity Studio and are never
touched from here.
]]

local LrApplication = import "LrApplication"
local LrFileUtils = import "LrFileUtils"
local LrLogger = import "LrLogger"
local LrPathUtils = import "LrPathUtils"
local LrTasks = import "LrTasks"
local LrView = import "LrView"

local Keywords = require "Keywords"
local Sanity = require "Sanity"

-- Documents\LrClassicLogs\DeasilPublish.log
local log = LrLogger("DeasilPublish")
log:enable("logfile")

local provider = {}

provider.supportsIncrementalPublish = "only"
provider.hideSections = { "exportLocation", "video" }
provider.allowFileFormats = { "JPEG" }
provider.allowColorSpaces = { "sRGB" }
provider.hidePrintResolution = true
provider.canExportVideo = false

provider.exportPresetFields = {
	{ key = "projectId", default = "ijvdggci" },
	{ key = "dataset", default = "production" },
	{ key = "token", default = "" },
	{ key = "siteUrl", default = "https://deasil.org" },
	{ key = "includeGps", default = false },
}

provider.titleForPublishedCollection = "Collection"
provider.titleForGoToPublishedPhoto = "Show on deasil.org"

function provider.getCollectionBehaviorInfo()
	return {
		defaultCollectionName = "deasil.org",
		defaultCollectionCanBeDeleted = false,
		canAddCollection = true,
		maxCollectionSetDepth = 3,
	}
end

-- Changing any of these marks a published photo "Modified", ready to republish.
function provider.metadataThatTriggersRepublish()
	return {
		default = false,
		title = true,
		caption = true,
		keywords = true,
		gps = true,
		dateCreated = true,
	}
end

function provider.sectionsForTopOfDialog(f, propertyTable)
	local bind = LrView.bind
	local share = LrView.share
	return {
		{
			title = "Sanity",
			synopsis = bind "dataset",
			f:row {
				f:static_text { title = "Project ID", width = share "deasil_label", alignment = "right" },
				f:edit_field { value = bind "projectId", width_in_chars = 16 },
			},
			f:row {
				f:static_text { title = "Dataset", width = share "deasil_label", alignment = "right" },
				f:edit_field { value = bind "dataset", width_in_chars = 16 },
			},
			f:row {
				f:static_text { title = "Write token", width = share "deasil_label", alignment = "right" },
				f:password_field { value = bind "token", width_in_chars = 40 },
			},
			f:row {
				f:static_text { title = "Site address", width = share "deasil_label", alignment = "right" },
				f:edit_field { value = bind "siteUrl", width_in_chars = 30 },
			},
			f:row {
				f:static_text { title = "", width = share "deasil_label" },
				f:checkbox {
					title = "Publish GPS coordinates (anyone can read them from the site's data)",
					value = bind "includeGps",
				},
			},
		},
	}
end

-- Photo metadata ---------------------------------------------------------------

local function nonEmpty(s)
	if type(s) == "string" and string.gsub(s, "%s", "") ~= "" then
		return s
	end
	return nil
end

local function shutter(seconds)
	if type(seconds) ~= "number" or seconds <= 0 then
		return nil
	end
	if seconds >= 1 then
		return (string.gsub(string.format("%.1f", seconds), "%.0$", "")) .. "s"
	end
	return "1/" .. tostring(math.floor(1 / seconds + 0.5))
end

local function aperture(value)
	if type(value) ~= "number" or value <= 0 then
		return nil
	end
	return "f/" .. (string.gsub(string.format("%.1f", value), "%.0$", ""))
end

local function cameraBody(photo)
	local make = nonEmpty(photo:getFormattedMetadata("cameraMake"))
	local model = nonEmpty(photo:getFormattedMetadata("cameraModel"))
	if make and model and string.sub(string.lower(model), 1, #make) ~= string.lower(make) then
		return make .. " " .. model
	end
	return model or make
end

-- Stored as a UTC instant, like the photos imported from SmugMug. Lightroom
-- usually gives the camera's clock time with no zone; that is read as this
-- computer's time zone (daylight saving included) and converted to UTC.
local function captureTime(photo)
	local iso = nonEmpty(photo:getRawMetadata("dateTimeOriginalISO8601"))
	if not iso then
		return nil
	end
	if string.match(iso, "Z$") or string.match(iso, "[%+%-]%d%d:?%d%d$") then
		return iso
	end
	local y, mo, d, h, mi, s = string.match(iso, "^(%d+)%-(%d+)%-(%d+)T(%d+):(%d+):?(%d*)")
	if not y then
		return nil
	end
	local ok, t = pcall(os.time, {
		year = tonumber(y), month = tonumber(mo), day = tonumber(d),
		hour = tonumber(h), min = tonumber(mi), sec = tonumber(s) or 0, isdst = nil,
	})
	if not ok or not t then -- before 1970 on Windows: keep the clock time
		return string.format("%s-%s-%sT%s:%s:%02dZ", y, mo, d, h, mi, tonumber(s) or 0)
	end
	return os.date("!%Y-%m-%dT%H:%M:%SZ", t)
end

local function refTo(id, withKey)
	local ref = { _type = "reference", _ref = id }
	if withKey then
		ref._key = id
	end
	return ref
end

-- Finds the photograph already holding this UUID, if any.
local function findExisting(settings, uuid)
	local body = Sanity.query(
		settings,
		'*[_type == "photograph" && lightroomUuid == $uuid][0]{_id, "slug": slug.current}',
		{ uuid = uuid }
	)
	local id = string.match(body, '"_id"%s*:%s*"([^"]+)"')
	local slug = string.match(body, '"slug"%s*:%s*"([^"]+)"')
	return id, slug
end

-- Builds every mutation for one photo. Returns the mutations, the document id
-- and the photo's slug.
local function mutationsFor(settings, photo, assetId)
	local uuid = photo:getRawMetadata("uuid")
	local docId, slug = findExisting(settings, uuid)
	docId = docId or ("photo-" .. uuid)
	slug = slug or string.lower(uuid)

	local kw = Keywords.read(photo)
	local mutations = {}

	-- Species and location documents: created if missing, and their place in
	-- the keyword tree kept current. Never their title, slug or description.
	for _, sp in ipairs(kw.species) do
		table.insert(mutations, {
			createIfNotExists = {
				_id = sp.id,
				_type = "species",
				title = sp.title,
				slug = { _type = "slug", current = sp.slug },
			},
		})
		local patch = {
			id = sp.id,
			set = {
				keywordPath = sp.keywordPath,
				groupPath = sp.groupPath,
				groupSlugs = sp.groupSlugs,
				nonNative = sp.nonNative,
			},
		}
		if sp.scientificName then
			patch.setIfMissing = { scientificName = sp.scientificName }
		end
		table.insert(mutations, { patch = patch })
	end
	for _, loc in ipairs(kw.locations) do
		table.insert(mutations, {
			createIfNotExists = {
				_id = loc.id,
				_type = "location",
				title = loc.title,
				slug = { _type = "slug", current = loc.slug },
			},
		})
		local set = { keywordPath = loc.keywordPath }
		if loc.parentSlug then
			set.parentSlug = loc.parentSlug
		end
		table.insert(mutations, { patch = { id = loc.id, set = set } })
	end

	-- The photograph.
	local set = {
		lightroomUuid = uuid,
		image = { _type = "image", asset = refTo(assetId) },
	}
	local unset = {}
	local function put(field, value)
		if value == nil or (type(value) == "table" and next(value) == nil) then
			table.insert(unset, field)
		else
			set[field] = value
		end
	end

	local width, height = string.match(assetId, "%-(%d+)x(%d+)%-%a+$")
	put("width", tonumber(width))
	put("height", tonumber(height))

	local speciesRefs, speciesNames = {}, {}
	for _, sp in ipairs(kw.species) do
		table.insert(speciesRefs, refTo(sp.id, true))
		table.insert(speciesNames, sp.title)
	end
	put("species", speciesRefs)
	put("speciesGroupSlugs", kw.groupSlugs)
	put("location", kw.locations[1] and refTo(kw.locations[1].id) or nil)
	put("locationSlugs", kw.locationSlugs)
	put("tags", kw.tags)

	put("caption", nonEmpty(photo:getFormattedMetadata("caption")))
	put("captureDateTime", captureTime(photo))
	put("shutterSpeed", shutter(photo:getRawMetadata("shutterSpeed")))
	put("aperture", aperture(photo:getRawMetadata("aperture")))
	local focal = photo:getRawMetadata("focalLength")
	put("focalLength", type(focal) == "number" and math.floor(focal + 0.5) or nil)
	put("cameraBody", cameraBody(photo))
	put("cameraLens", nonEmpty(photo:getFormattedMetadata("lens")))

	local gps = settings.includeGps and photo:getRawMetadata("gps") or nil
	if gps and gps.latitude and gps.longitude then
		put("gps", { _type = "geopoint", lat = gps.latitude, lng = gps.longitude })
	else
		put("gps", nil)
	end

	-- Title: Lightroom's title, else the species. With neither, an existing
	-- title is kept and a new photo gets its file name.
	local setIfMissing = { slug = { _type = "slug", current = slug } }
	local title = nonEmpty(photo:getFormattedMetadata("title"))
	if not title and #speciesNames > 0 then
		title = table.concat(speciesNames, ", ")
	end
	if title then
		set.title = title
	else
		setIfMissing.title = LrPathUtils.removeExtension(photo:getFormattedMetadata("fileName") or uuid)
	end

	table.insert(mutations, { createIfNotExists = { _id = docId, _type = "photograph" } })
	local patch = { id = docId, set = set, setIfMissing = setIfMissing }
	if #unset > 0 then
		patch.unset = unset
	end
	table.insert(mutations, { patch = patch })

	return mutations, docId, slug
end

-- Galleries ---------------------------------------------------------------

local function siteUrl(settings)
	return (string.gsub(settings.siteUrl or "", "/+$", ""))
end

-- Picks { id, slug } out of a query reply whose result is {_id, "slug": ...}.
local function idAndSlug(body)
	local id = string.match(body, '"_id"%s*:%s*"([^"]+)"')
	if not id then
		return nil
	end
	return { id = id, slug = string.match(body, '"slug"%s*:%s*"([^"]+)"') }
end

-- Finds the folder or album with this title inside the given parent folder, or
-- at the top (in no folder at all) when there is no parent.
local function findNode(settings, nodeType, title, parent)
	local where = parent and "_id in *[_id == $parent][0].children[]._ref"
		or 'count(*[_type == "folder" && references(^._id)]) == 0'
	local body = Sanity.query(
		settings,
		"*[_type == $type && title == $title && " .. where .. '][0]{_id, "slug": coalesce(slug.current, slug)}',
		{ type = nodeType, title = title, parent = parent and parent.id or "" }
	)
	return idAndSlug(body)
end

-- Appends a reference to an array field unless it is already there.
local function addReference(settings, docId, field, refId)
	local body = Sanity.query(
		settings,
		"count(*[_id == $doc && $ref in " .. field .. "[]._ref])",
		{ doc = docId, ref = refId }
	)
	if string.match(body, '"result"%s*:%s*0') then
		Sanity.mutate(settings, {
			{
				patch = {
					id = docId,
					setIfMissing = { [field] = Sanity.EMPTY_ARRAY },
					insert = { after = field .. "[-1]", items = { refTo(refId, true) } },
				},
			},
		})
	end
end

-- Finds or creates one level of the gallery tree and returns { id, slug }.
local function ensureNode(settings, nodeType, name, parent, slugParts)
	local node = findNode(settings, nodeType, name, parent)
	if not node then
		local slug = Keywords.slugify(name)
		node = {
			id = nodeType .. "-" .. table.concat(slugParts, "--"),
			slug = parent and parent.slug and (parent.slug .. "/" .. slug) or table.concat(slugParts, "/"),
		}
		Sanity.mutate(settings, {
			{
				createIfNotExists = {
					_id = node.id,
					_type = nodeType,
					title = name,
					slug = { _type = "slug", current = node.slug },
				},
			},
		})
	end
	if parent then
		addReference(settings, parent.id, "children", node.id)
	end
	return node
end

-- The album a published collection stands for, creating it and its folders if
-- needed. Returns nil for the default collection.
local function ensureAlbum(settings, exportContext)
	local info = exportContext.publishedCollectionInfo
	if not info or info.isDefaultCollection then
		return nil
	end

	local parent, slugParts = nil, {}
	for _, set in ipairs(info.parents or {}) do
		table.insert(slugParts, Keywords.slugify(set.name))
		parent = ensureNode(settings, "folder", set.name, parent, slugParts)
	end
	table.insert(slugParts, Keywords.slugify(info.name))
	local album = ensureNode(settings, "album", info.name, parent, slugParts)

	exportContext.exportSession:recordRemoteCollectionId(album.id)
	if album.slug then
		exportContext.exportSession:recordRemoteCollectionUrl(siteUrl(settings) .. "/photography/" .. album.slug)
	end
	return album
end

-- Publish service callbacks -------------------------------------------------

function provider.processRenderedPhotos(functionContext, exportContext)
	local settings = exportContext.propertyTable
	Sanity.checkSettings(settings)

	local info = exportContext.publishedCollectionInfo or {}
	local count = exportContext.exportSession:countRenditions()
	log:infof("Publishing %d photos from collection %q", count, tostring(info.name))
	local okAlbum, album = LrTasks.pcall(ensureAlbum, settings, exportContext)
	if not okAlbum then
		log:errorf("Gallery lookup failed for %q: %s", tostring(info.name), tostring(album))
		error(album)
	end

	local progress = exportContext:configureProgress {
		title = count == 1 and "Publishing 1 photo to deasil.org"
			or string.format("Publishing %d photos to deasil.org", count),
	}

	local published, failed = 0, 0
	for _, rendition in exportContext:renditions { stopIfCanceled = true } do
		local rendered, pathOrMessage = rendition:waitForRender()
		if progress:isCanceled() then
			break
		end
		if rendered then
			local photo = rendition.photo
			local ok, err = LrTasks.pcall(function()
				local assetId = Sanity.uploadImage(settings, pathOrMessage, LrPathUtils.leafName(pathOrMessage))
				local mutations, docId, slug = mutationsFor(settings, photo, assetId)
				Sanity.mutate(settings, mutations)
				if album then
					addReference(settings, album.id, "photographs", docId)
				end
				rendition:recordPublishedPhotoId(docId)
				rendition:recordPublishedPhotoUrl(siteUrl(settings) .. "/photography/" .. slug)
			end)
			LrFileUtils.delete(pathOrMessage)
			if ok then
				published = published + 1
			else
				failed = failed + 1
				log:errorf("%s: %s", tostring(photo:getFormattedMetadata("fileName")), tostring(err))
				rendition:uploadFailed(tostring(err))
			end
		else
			failed = failed + 1
			log:errorf("Render failed: %s", tostring(pathOrMessage))
		end
	end
	log:infof("Collection %q: %d published, %d failed%s", tostring(info.name), published, failed,
		progress:isCanceled() and ", canceled" or "")
end

-- Removing a photo from a published collection takes it out of that gallery.
-- The photograph document itself is deleted only once no gallery lists it. The
-- image asset and the species and location documents are always left alone.
function provider.deletePhotosFromPublishedCollection(publishSettings, arrayOfPhotoIds, deletedCallback, localCollectionId)
	Sanity.checkSettings(publishSettings)
	local collection = localCollectionId
		and LrApplication.activeCatalog():getPublishedCollectionByLocalIdentifier(localCollectionId)
	local albumId = collection and collection:getRemoteId()

	for _, id in ipairs(arrayOfPhotoIds) do
		if albumId and albumId ~= "" then
			Sanity.mutate(publishSettings, {
				{ patch = { id = albumId, unset = { 'photographs[_ref=="' .. id .. '"]' } } },
			})
		end
		local body = Sanity.query(publishSettings, 'count(*[_type == "album" && references($id)])', { id = id })
		if string.match(body, '"result"%s*:%s*0') then
			Sanity.mutate(publishSettings, { { delete = { id = id } } })
		end
		deletedCallback(id)
	end
end

-- Renaming a published collection renames its gallery. The gallery keeps its
-- address on the site.
function provider.renamePublishedCollection(publishSettings, info)
	local albumId = info.publishedCollection and info.publishedCollection:getRemoteId()
	if albumId and albumId ~= "" and info.name then
		Sanity.checkSettings(publishSettings)
		Sanity.mutate(publishSettings, { { patch = { id = albumId, set = { title = info.name } } } })
	end
end

-- Deleting a published collection deletes its gallery: the album is taken out
-- of its folder and removed. The photographs stay, under their species and
-- places and in any other gallery.
function provider.deletePublishedCollection(publishSettings, info)
	local albumId = info.remoteId
	if not albumId or albumId == "" then
		return
	end
	Sanity.checkSettings(publishSettings)
	local body = Sanity.query(publishSettings, '*[_type == "folder" && references($id)]._id', { id = albumId })
	local mutations = {}
	for folderId in string.gmatch(string.match(body, '"result"%s*:%s*%[(.-)%]') or "", '"([^"]+)"') do
		table.insert(mutations, { patch = { id = folderId, unset = { 'children[_ref=="' .. albumId .. '"]' } } })
	end
	table.insert(mutations, { delete = { id = albumId } })
	Sanity.mutate(publishSettings, mutations)
end

return provider
