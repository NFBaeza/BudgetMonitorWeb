// Dispatch by file extension, mirroring DatabaseWorker::parseStatementFile.
import { parseTabular } from './tabular.js'
import { parsePdf } from './pdf.js'

export async function parseStatement({ buffer, filename, bank, accountType, accountName }) {
  const ext = filename.split('.').pop().toLowerCase()
  if (ext === 'csv' || ext === 'xlsx' || ext === 'xls') {
    return parseTabular(buffer, { bank, accountType, accountName })
  }
  if (ext === 'pdf') {
    return parsePdf(buffer, { bank, accountType, accountName })
  }
  const err = new Error(`Unsupported file type: .${ext}`)
  err.status = 400
  throw err
}
