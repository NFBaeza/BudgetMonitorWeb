// PDF parsing. The desktop app parses PDFs with a C++ lib (bank-statement-parser)
// that uses Python `pdfplumber` for text extraction plus per-bank C++ classes.
// That logic is non-trivial to run inside Node, so instead of half-porting it we
// shell out to an external command you configure via PDF_PARSER_CMD.
//
// The command must read the PDF file path as its LAST argument and print a JSON
// array of { date, amount, category, description } objects to stdout. Tokens
// {bank} and {accountType} in the command string are substituted.
//
// If PDF_PARSER_CMD is empty, PDF import is reported as unsupported (use the
// desktop app for PDFs, or build the C++ parser into a JSON-emitting CLI).
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const execFileAsync = promisify(execFile)

export async function parsePdf(buffer, { bank, accountType, accountName }) {
  const cmdTemplate = process.env.PDF_PARSER_CMD?.trim()
  if (!cmdTemplate) {
    const err = new Error(
      'PDF import is not configured. Set PDF_PARSER_CMD in backend/.env, or import this PDF from the desktop app.'
    )
    err.status = 501
    throw err
  }

  const tmp = join(tmpdir(), `bm-${Date.now()}.pdf`)
  await writeFile(tmp, buffer)
  try {
    const resolved = cmdTemplate.replace('{bank}', bank).replace('{accountType}', accountType)
    const [bin, ...args] = resolved.split(' ').filter(Boolean)
    const { stdout } = await execFileAsync(bin, [...args, tmp], { maxBuffer: 10 * 1024 * 1024 })

    let parsed
    try {
      parsed = JSON.parse(stdout)
    } catch {
      const e = new Error(`PDF parser produced no valid JSON. Output: ${stdout.slice(0, 300)}`)
      e.status = 502
      throw e
    }
    // The parser emits either an array (success) or { error } it wants surfaced.
    if (parsed && parsed.error) {
      const e = new Error(parsed.error)
      e.status = 422
      throw e
    }
    if (!Array.isArray(parsed)) {
      const e = new Error('PDF parser did not return a transaction array.')
      e.status = 502
      throw e
    }
    return parsed.map((t) => ({ ...t, account: accountName }))
  } finally {
    await unlink(tmp).catch(() => {})
  }
}
