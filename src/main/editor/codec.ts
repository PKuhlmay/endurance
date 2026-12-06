import type { FileText, LineEnding } from '../../shared/editor'

/**
 * Between the bytes of a file and the text of the editor, without losing anything: encoding
 * what was decoded gives the same bytes. Whatever cannot be kept like that is refused.
 */

const byteOrderMark = '﻿'

export function detectLineEnding(text: string): LineEnding {
  const crlf = /\r\n/.test(text)
  const cr = /\r(?!\n)/.test(text)
  const lf = /(?<!\r)\n/.test(text)
  if (Number(crlf) + Number(cr) + Number(lf) > 1) return 'mixed'
  if (crlf) return 'crlf'
  return cr ? 'cr' : 'lf'
}

export function decodeText(bytes: Uint8Array): FileText | 'binary' | 'not-utf8' {
  if (bytes.includes(0)) return 'binary'
  let decoded: string
  try {
    decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return 'not-utf8'
  }
  const bom = decoded.startsWith(byteOrderMark)
  const raw = bom ? decoded.slice(1) : decoded
  const eol = detectLineEnding(raw)
  const text =
    eol === 'crlf' ? raw.replaceAll('\r\n', '\n') : eol === 'cr' ? raw.replaceAll('\r', '\n') : raw
  return { text, eol, bom }
}

/** Null if the text cannot be written as UTF-8 without changing it (half a surrogate pair). */
export function encodeText({ text, eol, bom }: FileText): Buffer | null {
  // The optional "\r" keeps a stray one from doubling, if the line breaks of the file changed
  // while the editor held text from before.
  const lines =
    eol === 'crlf'
      ? text.replace(/\r?\n/g, '\r\n')
      : eol === 'cr'
        ? text.replace(/\r?\n/g, '\r')
        : text
  const full = bom ? byteOrderMark + lines : lines
  const bytes = Buffer.from(full, 'utf8')
  return bytes.toString('utf8') === full ? bytes : null
}
