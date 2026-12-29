import { mkdir, writeFile } from 'node:fs/promises'
import type { SendReset } from './accounts.ts'

// A local-only substitute for sending mail. The token stays out of HTTP responses and logs.
export function localMail(origin: string): SendReset {
  return async (email, token) => {
    const inbox = new URL('../../../../.local/', import.meta.url)
    await mkdir(inbox, { recursive: true })
    const link = new URL('/reset-password#' + token, origin)
    await writeFile(new URL('last-reset.txt', inbox), [email, link.href, ''].join('\n'), { mode: 0o600 })
  }
}
