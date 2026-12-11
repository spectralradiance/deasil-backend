--[[
Publish service: Lightroom -> Sanity, for deasil.org.

For each photo in a published collection it
  1. uploads the rendered JPEG to Sanity as an image asset,
  2. makes sure a species document exists for each species keyword, and a
     location document for the place and each of its parents,
  3. creates or updates the photograph document: image, title, caption, camera
     data, species, location, tags.

The photo's Lightroom UUID is the key. A photograph already in Sanity with that
UUID (for example one imported from SmugMug and linked by the species import) is
updated in place, so it keeps its albums and its address on the site.

Species and location descriptions are written in Sanity Studio and are never
touched from here.
]]

local LrDate = import "LrDate"
local LrFileUtils = import "LrFileUtils"
local LrPathUtils = import "LrPathUtils"
local LrTasks = import "LrTasks"
local LrView = import "LrView"

local Keywords = require "Keywords"
local Sanity = require "Sanity"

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
		maxCollectionSetDepth = 0,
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

-- Lightroom gives the capture time without a zone. It's stored as if it were
-- UTC, which is also how the photos imported from SmugMug were stored.
local function captureTime(photo)
	local iso = nonEmpty(photo:getRawMetadata("dateTimeOriginalISO8601"))
	if not iso then
		return nil
	end
	if string.match(iso, "Z$") or string.match(iso, "[%+%-]%d%d:?%d%d$") then
		return iso
	end
	if not string.match(iso, "T") then
		return nil
	end
	return iso .. "Z"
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

-- Publish service callbacks -------------------------------------------------

function provider.processRenderedPhotos(functionContext, exportContext)
	local settings = exportContext.propertyTable
	Sanity.checkSettings(settings)

	local count = exportContext.exportSession:countRenditions()
	local progress = exportContext:configureProgress {
		title = count == 1 and "Publishing 1 photo to deasil.org"
			or string.format("Publishing %d photos to deasil.org", count),
	}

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
				rendition:recordPublishedPhotoId(docId)
				rendition:recordPublishedPhotoUrl(string.gsub(settings.siteUrl or "", "/+$", "") .. "/photos/" .. slug)
			end)
			LrFileUtils.delete(pathOrMessage)
			if not ok then
				rendition:uploadFailed(tostring(err))
			end
		end
	end
end

-- Removing a photo from a published collection deletes its photograph document.
-- Sanity refuses while an album still lists the photo; take it out of the album
-- in Studio first. The image asset and the species documents are left alone.
function provider.deletePhotosFromPublishedCollection(publishSettings, arrayOfPhotoIds, deletedCallback)
	Sanity.checkSettings(publishSettings)
	for _, id in ipairs(arrayOfPhotoIds) do
		Sanity.mutate(publishSettings, { { delete = { id = id } } })
		deletedCallback(id)
	end
end

return provider
