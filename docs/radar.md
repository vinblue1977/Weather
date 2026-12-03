# Radar and map data sources

The app is US-only. The Map tab shows radar over a dark basemap, both from free sources that need no API key.

## Radar: NWS MRMS

- Source: the National Weather Service's Multi-Radar/Multi-Sensor (MRMS) radar, served as OGC WMS layers. Hosts: `opengeo.ncep.noaa.gov` and `mapservices.weather.noaa.gov` (`radar_base_reflectivity_time`, time-enabled, updates about every 10 minutes).
- Coverage: the contiguous US, Alaska, Hawaii, the Caribbean and Guam.
- Cost: free, no key.
- Attribution: credit NOAA/NWS in the map. Never imply NOAA endorses the app, and never present modified data as unaltered NOAA data.
- Not confirmed: NOAA states its open data may be used as desired, but no written terms were found for these WMS endpoints specifically. For questions or outages, use the contact on the NWS GIS web services page.

## Basemap: CARTO Dark Matter

- Raster tiles, free with attribution, no key: "Map tiles by Carto, under CC BY 3.0. Data by OpenStreetMap, under ODbL."
- Not confirmed: CARTO's site now advertises API keys with free tiers for non-commercial use. The keyless `basemaps.cartocdn.com` URL still works, but CARTO could require a key later. If so, add the key to the tile URL.

## Rejected

- RainViewer: free tier is for personal and educational use only.
- OpenStreetMap's own tiles: no dark style, and the tile policy forbids heavy use.
- LibreWXR (self-hosted radar): needs hosting, which breaks the free-tier rule.
- Stadia, Jawg: need a signup and key.

## Content Security Policy

Allow only the tile hosts the Map tab uses, in `img-src` for raster tiles, plus the `blob:` scheme: `RadarTile` recolours weak echoes in a canvas and shows the result as a `blob:` image, and without `blob:` the browser blocks it (the plain tile shows instead, with only a console error). Add nothing else broader. Vector tiles would also need `connect-src`, which is another reason to stay with raster.

## Warnings layer (Map, Layers button)
- Source: the National Weather Service's watches, warnings and advisories map, `https://mapservices.weather.noaa.gov/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/export` (layer 1 "WatchesWarnings"; layer 0 is "CurrentWarnings"). It is drawn as 256 px image tiles over the radar in NWS's own colours, refetched about every 5 minutes, and uses the same host the CSP already allows for radar (`img-src`).
- Failure: a tile that cannot be loaded keeps the older image, and the legend says warnings may be missing, so an empty map is never read as "no warnings". The Alerts tab remains the place to check.

## Wind layer (Map, Layers button)

- Off by default; nothing is requested until it is switched on.
- Source: Open-Meteo current 10 m wind speed and direction in mph, a 180-point grid over the lower 48 states in one request (`frontend/src/map/wind.ts`). Open-Meteo counts each location towards its free daily limit.
- Reused for 30 minutes and not requested while the page is hidden; after a failed refresh the old grid serves for up to 2 hours.
- Arrows are interpolated (speed and direction separately) to an even screen spacing and point where the wind blows to. They are current wind and do not follow the radar time slider.
- No arrows outside the grid. No CSP change: `api.open-meteo.com` is already allowed.

