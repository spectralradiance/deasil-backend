--[[
Reads a photo's keywords under "Organized" and turns them into Sanity ids and slugs.

The id and slug rules here are the same as in scripts/keywordIds.ts, which the
species import uses. Change both together, or the plugin and the import will
create two documents for one keyword.

    slugify       lower-case; apostrophes dropped; every other run of characters
                  that isn't a-z or 0-9 becomes one "-"; no leading/trailing "-"
    species id    "species-" + slugify(leaf name without " (non-native)")
    location id   "location-" + the slug of each level joined by "--"
    location slug the slug of each level joined by "/"
]]

local K = {}

K.SEP = " > "
K.ROOT = "Organized"
K.PUBLISH = "Publish"

local function trim(s)
	return (string.gsub(string.gsub(s, "^%s+", ""), "%s+$", ""))
end

function K.slugify(name)
	local s = string.lower(name)
	s = string.gsub(s, "'", "")
	s = string.gsub(s, "\226\128\153", "") -- typographic apostrophe (U+2019)
	s = string.gsub(s, "[^a-z0-9]+", "-")
	s = string.gsub(s, "^%-+", "")
	s = string.gsub(s, "%-+$", "")
	return s
end

local SUFFIXES = { "(non-native)", "(location)" }

-- Display name: no "(non-native)" / "(Location)" suffix, no "!! " sort prefix.
function K.cleanName(name)
	name = trim(name)
	local lower = string.lower(name)
	for _, suffix in ipairs(SUFFIXES) do
		if #lower >= #suffix and string.sub(lower, -#suffix) == suffix then
			name = string.sub(name, 1, #name - #suffix)
			break
		end
	end
	name = string.gsub(name, "^[!%s]+", "")
	return trim(name)
end

function K.isNonNative(name)
	local lower = string.lower(trim(name))
	local suffix = SUFFIXES[1]
	return #lower >= #suffix and string.sub(lower, -#suffix) == suffix
end

-- { "Animal", "Bird" } -> { "animal", "animal/bird" }
function K.cumulativeSlugs(parts)
	local out = {}
	for i, p in ipairs(parts) do
		local s = K.slugify(K.cleanName(p))
		out[i] = (i == 1) and s or (out[i - 1] .. "/" .. s)
	end
	return out
end

function K.speciesId(leaf)
	return "species-" .. K.slugify(K.cleanName(leaf))
end

function K.locationId(parts)
	local slugs = {}
	for i, p in ipairs(parts) do
		slugs[i] = K.slugify(K.cleanName(p))
	end
	return "location-" .. table.concat(slugs, "--")
end

-- The keyword's names from the top of the tree down to itself.
local function pathOf(keyword)
	local parts = {}
	local kw = keyword
	while kw do
		table.insert(parts, 1, kw:getName())
		kw = kw:getParent()
	end
	return parts
end

local function slice(list, from, to)
	local out = {}
	for i = from, to or #list do
		table.insert(out, list[i])
	end
	return out
end

local function cleanAll(parts)
	local out = {}
	for i, p in ipairs(parts) do
		out[i] = K.cleanName(p)
	end
	return out
end

--[[
Returns
    species        list of { id, title, slug, keywordPath, groupPath, groupSlugs,
                   nonNative, scientificName }
    groupSlugs     list of every species-group slug the photo belongs to
    locations      list of { id, title, slug, keywordPath, parentSlug }: the
                   photo's place, then each of its parents
    locationSlugs  list of the place's slug and each parent's
    tags           leaf names of other keywords under Organized
]]
function K.read(photo)
	local result = { species = {}, groupSlugs = {}, locations = {}, locationSlugs = {}, tags = {} }
	local seenGroup, seenTag = {}, {}
	local deepestLocation = nil

	for _, keyword in ipairs(photo:getRawMetadata("keywords") or {}) do
		local path = pathOf(keyword)
		if path[1] == K.ROOT and #path >= 3 and keyword:getName() ~= K.PUBLISH then
			local tree = path[2]
			local parts = slice(path, 3)
			if tree == "Species" then
				local children = keyword:getChildren() or {}
				local isSpecies = #children == 0 and #parts >= 2
				local groups = isSpecies and slice(parts, 1, #parts - 1) or parts
				local groupSlugs = K.cumulativeSlugs(groups)
				for _, s in ipairs(groupSlugs) do
					if not seenGroup[s] then
						seenGroup[s] = true
						table.insert(result.groupSlugs, s)
					end
				end
				if isSpecies then
					local leaf = parts[#parts]
					local synonyms = keyword:getSynonyms() or {}
					table.insert(result.species, {
						id = K.speciesId(leaf),
						title = K.cleanName(leaf),
						slug = K.slugify(K.cleanName(leaf)),
						keywordPath = table.concat(parts, K.SEP),
						groupPath = cleanAll(groups),
						groupSlugs = groupSlugs,
						nonNative = K.isNonNative(leaf),
						scientificName = synonyms[1],
					})
				end
			elseif tree == "Location" then
				if not deepestLocation or #parts > #deepestLocation then
					deepestLocation = parts
				end
			else
				local tag = K.cleanName(parts[#parts])
				if not seenTag[tag] then
					seenTag[tag] = true
					table.insert(result.tags, tag)
				end
			end
		end
	end

	if deepestLocation then
		local slugs = K.cumulativeSlugs(deepestLocation)
		result.locationSlugs = slugs
		for i = #deepestLocation, 1, -1 do
			local prefix = slice(deepestLocation, 1, i)
			table.insert(result.locations, {
				id = K.locationId(prefix),
				title = K.cleanName(prefix[i]),
				slug = slugs[i],
				keywordPath = table.concat(prefix, K.SEP),
				parentSlug = slugs[i - 1],
			})
		end
	end

	return result
end

return K
