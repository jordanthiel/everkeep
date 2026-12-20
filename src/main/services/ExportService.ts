import { writeFileSync } from 'fs'
import type { ExportReportInput } from '../../shared/types/entry'
import type { VaultMetadata } from '../../shared/types/vault'
import { ReportBuilder } from './ReportBuilder'

export class ExportService extends ReportBuilder {
  writeReport(metadata: VaultMetadata, input: ExportReportInput, options: { watermark?: boolean } = {}): { path: string } {
    writeFileSync(input.destinationPath, this.buildHtml(metadata, input, Boolean(options.watermark)), { encoding: 'utf8', mode: 0o600 })
    return { path: input.destinationPath }
  }
}
