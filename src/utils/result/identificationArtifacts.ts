import type { IdentificationArtifactCheck, IdentificationArtifactStatus } from '@/types/identification/results'

const statusLabels: Record<IdentificationArtifactStatus, string> = {
  AVAILABLE: '可读取',
  BUSY: '文件使用中',
  UNVERIFIED: '文件待核实',
  UNREADABLE: '文件暂时不可读',
  MISSING: '已确认缺件',
}

export function identificationArtifactLabel(status: IdentificationArtifactStatus): string {
  return statusLabels[status]
}

export function identificationArtifactNotice(check: IdentificationArtifactCheck | undefined): string | null {
  switch (check?.status) {
  case 'BUSY':
    return '分类成果文件暂时被占用。请稍后重新查询并核对文件状态。'
  case 'UNVERIFIED':
    return '分类成果文件待核实。请稍后重新查询并核对文件状态。'
  case 'UNREADABLE':
    return '分类成果文件暂时无法读取。请稍后重新查询并核对文件状态。'
  case 'MISSING': {
    const names = check.missing.map(file => file === 'classes.tif' ? '分类栅格' : '有效范围掩膜')
    return `已确认缺失${names.length === 0 ? '分类成果文件' : names.join('、')}。`
  }
  default:
    return null
  }
}
