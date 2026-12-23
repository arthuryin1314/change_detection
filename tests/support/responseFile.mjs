import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'

export const pngFile = new Blob([
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgBAAAAwACS/Xd6gAAAABJRU5ErkJggg==', 'base64'),
], { type: 'image/png' })

export const tiffFile = new Blob([
  Buffer.from('SUkqAAgAAAAJAAABBAABAAAAAQAAAAEBBAABAAAAAQAAAAIBAwABAAAACAAAAAMBAwABAAAAAQAAAAYBAwABAAAAAQAAABEBBAABAAAAegAAABYBBAABAAAAAQAAABcBBAABAAAAAQAAABwBAwABAAAAAQAAAAAAAAAB', 'base64'),
], { type: 'image/tiff' })

export function pdfFile() {
  let content = '%PDF-1.4\n'
  const objectOffsets = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
  ].map((object, index) => {
    const offset = content.length
    content += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset.toString().padStart(10, '0')
  })
  const xrefOffset = content.length
  content += 'xref\n0 4\n0000000000 65535 f \n'
  content += objectOffsets.map(offset => `${offset} 00000 n \n`).join('')
  content += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return new Blob([content], { type: 'application/pdf' })
}

export function zipFile(comment = '') {
  const zip = Buffer.from(
    'UEsDBBQAAAAAAAAAIQCvDZXPHQAAAB0AAAAKAAAAcmVzdWx0LnR4dHJlc3VsdCBmaWxlIGZvciB2ZXJpZmljYXRpb24KUEsBAhQAFAAAAAAAAAAhAK8Nlc8dAAAAHQAAAAoAAAAAAAAAAAAAAIABAAAAAHJlc3VsdC50eHRQSwUGAAAAAAEAAQA4AAAARQAAAAAA',
    'base64',
  )
  zip.writeUInt16LE(Buffer.byteLength(comment), zip.length - 2)
  return new Blob([zip, comment], { type: 'application/zip' })
}

export function vectorFile(format) {
  if (format === 'shp') return zipFile()
  const gpkg = readFileSync(new URL('./fixtures/empty.gpkg', import.meta.url))
  return new Blob([gpkg], { type: 'application/geopackage+sqlite3' })
}
