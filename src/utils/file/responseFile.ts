export type ResponseFileFormat = 'pdf' | 'zip' | 'gpkg' | 'tiff' | 'png' | 'legend'

const textBytes = new TextEncoder()
const signatures = {
  pdf: [textBytes.encode('%PDF-')],
  zip: [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06]],
  gpkg: [textBytes.encode('SQLite format 3\0')],
  tiff: [[73, 73, 42, 0], [77, 77, 0, 42], [73, 73, 43, 0], [77, 77, 0, 43]],
  png: [[137, 80, 78, 71, 13, 10, 26, 10]],
}

const minimumSizes = { pdf: 32, zip: 22, gpkg: 512, tiff: 32, png: 57 }
const pngEnd = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]
const zipEndSize = 22
const zipMaxCommentSize = 0xffff

const mediaTypes: Record<ResponseFileFormat, string> = {
  pdf: 'application/pdf',
  zip: 'application/zip',
  gpkg: 'application/geopackage+sqlite3',
  tiff: 'image/tiff',
  png: 'image/png',
  legend: 'application/json',
}

async function hasZipEnd(blob: Blob): Promise<boolean> {
  const end = new DataView(await blob.slice(-(zipEndSize + zipMaxCommentSize)).arrayBuffer())
  for (let offset = end.byteLength - zipEndSize; offset >= 0; offset -= 1) {
    if (end.getUint32(offset, true) !== 0x06054b50) continue
    const commentSize = end.getUint16(offset + 20, true)
    if (offset + zipEndSize + commentSize === end.byteLength) return true
  }
  return false
}

export async function validateResponseFile(blob: Blob, format: ResponseFileFormat): Promise<Blob | null> {
  if (format === 'legend') {
    // The legend lists a fixed set of classes and at most 30 transitions.
    if (blob.size > 64 * 1024) return null
    try {
      const legend: unknown = JSON.parse(await blob.text())
      if (typeof legend !== 'object' || legend === null ||
          !('classes' in legend) || !Array.isArray(legend.classes) ||
          !('transitions' in legend) || !Array.isArray(legend.transitions)) return null
    } catch {
      return null
    }
  } else {
    if (blob.size < minimumSizes[format]) return null
    const header = new Uint8Array(await blob.slice(0, format === 'gpkg' ? 72 : 8).arrayBuffer())
    if (!signatures[format].some(signature => Array.from(signature).every((byte, index) => header[index] === byte))) {
      return null
    }
    if (format === 'gpkg') {
      const applicationId = new TextDecoder().decode(header.subarray(68, 72))
      if (!['GPKG', 'GP10', 'GP11'].includes(applicationId)) return null
    }
    if (format === 'pdf') {
      const tail = await blob.slice(-1024).text()
      if (!/(?:^|[\r\n])%%EOF[\t\n\f\r ]*$/.test(tail)) return null
    }
    if (format === 'zip' && !await hasZipEnd(blob)) return null
    if (format === 'png') {
      const tail = new Uint8Array(await blob.slice(-pngEnd.length).arrayBuffer())
      if (!pngEnd.every((byte, index) => tail[index] === byte)) return null
    }
  }
  const type = mediaTypes[format]
  return blob.type === type ? blob : blob.slice(0, blob.size, type)
}
