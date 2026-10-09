import assert from 'node:assert/strict'
import test from 'node:test'

globalThis.window = { location: { origin: 'http://localhost' } }

await import('../src/components/map/projections.ts')
const mapModule = await import('../src/components/map/openlayers.ts')
const { get: getProjection } = await import('ol/proj.js')
const { fitMapToBbox, parseWmsConfig } = mapModule.default ?? mapModule

test('parseWmsConfig normalizes GeoServer URLs and layer names', () => {
  assert.deepEqual(
    parseWmsConfig({
      wms_url: 'https://example.com/api/geoserver/wms?LAYERS=water&FORMAT=image/jpeg',
      layer_name: 'fallback',
    }),
    {
      serviceUrl: '/geoserver/wms',
      params: {
        LAYERS: 'change-detection:water',
        FORMAT: 'image/jpeg',
        TRANSPARENT: true,
      },
    },
  )
  assert.equal(parseWmsConfig({ wms_url: '', layer_name: 'water' }), null)
})

test('fitMapToBbox fits valid extents and ignores invalid ones', () => {
  const calls = []
  const map = {
    getView: () => ({
      fit: (...args) => calls.push(args),
      getProjection: () => 'EPSG:3857',
    }),
  }

  fitMapToBbox(map, [100, 30, 101, 31])
  fitMapToBbox(map, null)
  fitMapToBbox(map, [101, 31, 100, 30])

  assert.equal(calls.length, 1)
  assert.equal(calls[0][0].length, 4)
})

test('registers the result grid projection used by change detection', () => {
  assert.ok(getProjection('EPSG:4528'))
})
