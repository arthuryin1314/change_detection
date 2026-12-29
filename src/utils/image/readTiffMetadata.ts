import type { GeoTIFFImage } from 'geotiff'
import proj4 from 'proj4'

export interface TiffMetadata {
  missingCrs: boolean
  resolution: { x: number; y: number; unit: string; metres: boolean } | null
  captureDate: { value: string; source: string } | null
}

const headerReadBudget = 256 * 1024

function readResolution(image: GeoTIFFImage, keys: ReturnType<GeoTIFFImage['getGeoKeys']>): TiffMetadata['resolution'] {
  const matrix = image.fileDirectory.getValue('ModelTransformation')
  const scale = image.fileDirectory.getValue('ModelPixelScale')
  let x: number
  let y: number
  if (matrix?.length === 16) {
    x = Math.hypot(matrix[0]!, matrix[4]!)
    y = Math.hypot(matrix[1]!, matrix[5]!)
  } else if (scale?.length === 3) {
    x = Math.abs(scale[0]!)
    y = Math.abs(scale[1]!)
  } else {
    return null
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || x <= 0 || y <= 0) return null

  const model = keys?.GTModelTypeGeoKey
  const projectedCode: unknown = keys?.ProjectedCSTypeGeoKey
  const citation: unknown = keys?.PCSCitationGeoKey
  const linear = keys?.ProjLinearUnitsGeoKey
  const angular = keys?.GeogAngularUnitsGeoKey
  const projected = model === 1 || (model === 32767 && typeof citation === 'string'
    && /^(?:ESRI PE String\s*=\s*)?(?:PROJCS|PROJCRS)\s*\[/iu.test(citation.trim()))
  if (projected && (linear === 9001 || (linear === undefined && typeof projectedCode === 'number'
    && proj4.defs(`EPSG:${projectedCode}`)?.units === 'm'))) {
    return { x, y, unit: '米/像素', metres: true }
  }
  if (model === 2 && angular === 9102) return { x, y, unit: '度/像素', metres: false }
  if (model === 2 && angular === 9101) return { x, y, unit: '弧度/像素', metres: false }
  if (projected && (linear === 9002 || linear === 9003)) {
    return { x, y, unit: linear === 9002 ? '英尺/像素' : '美国测量英尺/像素', metres: false }
  }
  const code = projected ? linear : model === 2 ? angular : undefined
  const unit = typeof code === 'number' ? `GeoTIFF 单位代码 ${code}/像素` : '单位未知'
  return { x, y, unit, metres: false }
}

function dateValue(value: unknown, exif: boolean): string | undefined {
  if (typeof value !== 'string') return
  const pattern = exif
    ? /^(\d{4}):(\d{2}):(\d{2}) (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u
    : /^(\d{4})-(\d{2})-(\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/u
  const text = value.endsWith('\0') ? value.slice(0, -1) : value
  const match = pattern.exec(text.trim())
  if (!match || match[1] === '0000') return
  const date = `${match[1]}-${match[2]}-${match[3]}`
  const parsed = new Date(date)
  if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) return date
}

export async function readTiffMetadata(file: File, signal: AbortSignal): Promise<TiffMetadata> {
  const { GeoTIFF } = await import('geotiff')
  let remainingBytes = headerReadBudget
  const source: Parameters<typeof GeoTIFF.fromSource>[0] = {
    fileSize: file.size,
    async fetch(slices) {
      return Promise.all(slices.map(async slice => (await this.fetchSlice(slice)).data))
    },
    async fetchSlice({ offset, length }) {
      signal.throwIfAborted()
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= file.size
        || !Number.isSafeInteger(length) || length <= 0) {
        throw new RangeError('Invalid TIFF header range')
      }
      const bytes = Math.min(length, file.size - offset)
      remainingBytes -= bytes
      if (remainingBytes < 0) throw new RangeError('TIFF header read budget exceeded')
      const data = await file.slice(offset, offset + bytes).arrayBuffer()
      signal.throwIfAborted()
      return { offset, length: bytes, data }
    },
    async close() {},
  }
  const tiff = await GeoTIFF.fromSource(source, undefined, signal)
  const image = await tiff.getImage()
  const keys = image.getGeoKeys()
  const missingCrs = !keys || Object.keys(keys).every(key => key === 'GTRasterTypeGeoKey')
  const resolution = readResolution(image, keys)

  const dateCandidates: { value: string; source: string }[] = []
  try {
    const metadata = await image.getGDALMetadata()
    if (metadata) {
      for (const key of ['ACQUISITION_DATE', 'ACQUISITION_DATETIME', 'EXIF_DateTimeOriginal']) {
        const value = dateValue(metadata[key], key === 'EXIF_DateTimeOriginal')
        if (value) dateCandidates.push({ value, source: key })
      }
    }
  } catch {
    // 可选日期标签读失败仍可核对已经读出的空间资料。
    signal.throwIfAborted()
  }
  try {
    // TIFF 标签 34665 指向 EXIF 子目录，和库中的显示名称无关。
    const exifPointer: unknown = await image.fileDirectory.loadValue(34665)
    const exifOffset = typeof exifPointer === 'bigint' ? Number(exifPointer) : exifPointer
    const exif = typeof exifOffset === 'number' && exifOffset > 0
      ? await tiff.parser.parseFileDirectoryAt(exifOffset)
      : image.fileDirectory
    const value = dateValue(await exif.loadValue('DateTimeOriginal'), true)
    if (value) dateCandidates.push({ value, source: 'EXIF DateTimeOriginal' })
  } catch {
    signal.throwIfAborted()
  }
  const firstDate = dateCandidates[0]
  const captureDate = firstDate && dateCandidates.every(candidate => candidate.value === firstDate.value)
    ? firstDate
    : null
  return { missingCrs, resolution, captureDate }
}
