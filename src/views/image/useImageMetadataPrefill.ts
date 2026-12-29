import { onScopeDispose, shallowRef, type Ref } from 'vue'
import type { ImageMetadata } from '@/types/image/catalog'
import { readTiffMetadata, type TiffMetadata } from '@/utils/image/readTiffMetadata'

type PrefilledField = 'imageName' | 'captureDate' | 'resolutionX' | 'resolutionY'
type EditableField = PrefilledField | 'separateResolution'
type FileInspection =
  | { status: 'reading' | 'unreadable' }
  | { status: 'ready'; metadata: TiffMetadata; suggestions: { x: string; y: string } | null }

const suggestionFormat = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumFractionDigits: 4,
})

function resolutionSuggestion(raw: number): string {
  const suggestion = suggestionFormat.format(raw)
  return suggestion === '0' ? '' : suggestion
}

export function useImageMetadataPrefill(
  form: Ref<ImageMetadata>, separateResolution: Ref<boolean>, dialogSignal: AbortSignal,
) {
  const inspection = shallowRef<FileInspection | null>(null)
  const edited = new Set<EditableField>()
  let fileRead: AbortController | null = null
  let beforeSelection: { form: ImageMetadata; separateResolution: boolean } | null = null

  function clearFile(): void {
    fileRead?.abort()
    fileRead = null
    inspection.value = null
    if (!beforeSelection) return
    const previous = beforeSelection.form
    if (!edited.has('imageName')) form.value.imageName = previous.imageName
    if (!edited.has('captureDate')) form.value.captureDate = previous.captureDate
    if (!edited.has('resolutionX')) form.value.resolutionX = previous.resolutionX
    if (!edited.has('resolutionY')) form.value.resolutionY = previous.resolutionY
    const keptManualY = edited.has('resolutionY') && form.value.resolutionY !== previous.resolutionY
    separateResolution.value = beforeSelection.separateResolution || keptManualY
    beforeSelection = null
  }

  function reset(): void {
    clearFile()
    edited.clear()
  }

  async function inspect(file: File): Promise<void> {
    clearFile()
    if (dialogSignal.aborted) return
    edited.delete('separateResolution')
    beforeSelection = { form: { ...form.value }, separateResolution: separateResolution.value }
    if (!edited.has('imageName')) form.value.imageName = file.name.replace(/\.tiff?$/iu, '')
    if (!edited.has('captureDate')) form.value.captureDate = ''
    if (!edited.has('resolutionX')) form.value.resolutionX = ''
    if (!edited.has('resolutionY')) form.value.resolutionY = ''
    separateResolution.value = true
    const controller = new AbortController()
    fileRead = controller
    const signal = AbortSignal.any([controller.signal, dialogSignal])
    inspection.value = { status: 'reading' }
    try {
      const metadata = await readTiffMetadata(file, signal)
      if (signal.aborted) return
      const { resolution, captureDate } = metadata
      const suggestions = resolution?.metres ? {
        x: resolutionSuggestion(resolution.x), y: resolutionSuggestion(resolution.y),
      } : null
      if (suggestions) {
        if (!edited.has('resolutionX')) form.value.resolutionX = suggestions.x
        if (!edited.has('resolutionY')) form.value.resolutionY = suggestions.y
      }
      if (!edited.has('separateResolution') && !edited.has('resolutionY')) {
        separateResolution.value = !suggestions?.x || !suggestions.y || resolution?.x !== resolution?.y
          || form.value.resolutionX !== form.value.resolutionY
      }
      if (!edited.has('captureDate') && captureDate) form.value.captureDate = captureDate.value
      inspection.value = { status: 'ready', metadata, suggestions }
    } catch {
      if (!signal.aborted) inspection.value = { status: 'unreadable' }
    }
  }

  onScopeDispose(clearFile)

  return {
    inspection,
    inspect,
    clearFile,
    reset,
    markEdited: (field: EditableField) => { edited.add(field) },
  }
}
