import assert from 'node:assert/strict'
import test from 'node:test'

globalThis.window = { location: { origin: 'http://localhost' } }

await import('../../src/utils/map/projections.ts')
const mapModule = await import('../../src/utils/map/openlayers.ts')
const { get: getProjection } = await import('ol/proj.js')
const { fitMapToBbox } = mapModule.default ?? mapModule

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
