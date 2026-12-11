--[[
The three Sanity HTTP calls the publish service needs: upload an image asset,
run a query, and apply mutations. Plus a small JSON encoder (Lightroom's Lua has
none); responses are only ever picked apart with string patterns.
]]

local LrHttp = import "LrHttp"

local S = {}

local API_VERSION = "v2024-01-01"

-- JSON ---------------------------------------------------------------------

local ESCAPES = {
	['"'] = '\\"',
	["\\"] = "\\\\",
	["\n"] = "\\n",
	["\r"] = "\\r",
	["\t"] = "\\t",
}

local function escapeChar(c)
	return ESCAPES[c] or string.format("\\u%04x", string.byte(c))
end

-- A table with a first element is an array; any other table is an object.
-- An empty table would come out as {}; use S.EMPTY_ARRAY where [] is meant.
S.EMPTY_ARRAY = {}

function S.encode(value)
	local t = type(value)
	if value == S.EMPTY_ARRAY then
		return "[]"
	end
	if t == "nil" then
		return "null"
	elseif t == "boolean" then
		return value and "true" or "false"
	elseif t == "number" then
		return (string.gsub(string.format("%.14g", value), ",", "."))
	elseif t == "string" then
		return '"' .. string.gsub(value, '[%c"\\]', escapeChar) .. '"'
	elseif t == "table" then
		local out = {}
		if value[1] ~= nil then
			for _, item in ipairs(value) do
				table.insert(out, S.encode(item))
			end
			return "[" .. table.concat(out, ",") .. "]"
		end
		local keys = {}
		for k in pairs(value) do
			table.insert(keys, k)
		end
		table.sort(keys)
		for _, k in ipairs(keys) do
			table.insert(out, S.encode(tostring(k)) .. ":" .. S.encode(value[k]))
		end
		return "{" .. table.concat(out, ",") .. "}"
	end
	error("Can't encode a " .. t .. " as JSON")
end

-- HTTP ---------------------------------------------------------------------

local function urlEncode(s)
	return (string.gsub(s, "[^%w%-_%.~]", function(c)
		return string.format("%%%02X", string.byte(c))
	end))
end

local function base(settings)
	return "https://" .. settings.projectId .. ".api.sanity.io/" .. API_VERSION
end

local function headers(settings, contentType)
	local h = { { field = "Authorization", value = "Bearer " .. (settings.token or "") } }
	if contentType then
		table.insert(h, { field = "Content-Type", value = contentType })
	end
	return h
end

local function check(what, body, responseHeaders)
	if not body then
		local err = responseHeaders and responseHeaders.error
		error(what .. " failed: " .. tostring(err and err.name or "no response from Sanity"))
	end
	local status = responseHeaders and responseHeaders.status
	if status and status >= 300 then
		local message = string.match(body, '"description"%s*:%s*"([^"]*)"')
			or string.match(body, '"message"%s*:%s*"([^"]*)"')
			or string.sub(body, 1, 300)
		error(what .. " failed (HTTP " .. tostring(status) .. "): " .. message)
	end
	return body
end

function S.checkSettings(settings)
	if not settings.projectId or settings.projectId == "" or not settings.dataset or settings.dataset == "" then
		error("Set the Sanity project ID and dataset in the publish service settings.")
	end
	if not settings.token or settings.token == "" then
		error("Set a Sanity write token in the publish service settings.")
	end
end

-- Uploads a JPEG and returns the asset id, e.g. "image-<hash>-3000x2000-jpg".
-- Sanity keys assets by content, so uploading the same file twice is harmless.
function S.uploadImage(settings, path, filename)
	local file = io.open(path, "rb")
	if not file then
		error("Could not read the rendered file " .. path)
	end
	local bytes = file:read("*a")
	file:close()

	local url = base(settings) .. "/assets/images/" .. settings.dataset .. "?filename=" .. urlEncode(filename)
	local body, responseHeaders = LrHttp.post(url, bytes, headers(settings, "image/jpeg"), "POST", 300)
	check("Image upload", body, responseHeaders)
	local id = string.match(body, '"_id"%s*:%s*"(image%-[^"]+)"')
	if not id then
		error("Image upload: Sanity's reply had no asset id")
	end
	return id
end

-- Runs a GROQ query with string parameters and returns the raw JSON reply.
function S.query(settings, groq, params)
	local url = base(settings) .. "/data/query/" .. settings.dataset .. "?query=" .. urlEncode(groq)
	for name, value in pairs(params or {}) do
		url = url .. "&" .. urlEncode("$" .. name) .. "=" .. urlEncode(S.encode(value))
	end
	local body, responseHeaders = LrHttp.get(url, headers(settings), 60)
	return check("Query", body, responseHeaders)
end

-- Applies a list of mutations as one transaction.
function S.mutate(settings, mutations)
	local url = base(settings) .. "/data/mutate/" .. settings.dataset
	local body, responseHeaders =
		LrHttp.post(url, S.encode({ mutations = mutations }), headers(settings, "application/json"), "POST", 60)
	return check("Saving to Sanity", body, responseHeaders)
end

return S
