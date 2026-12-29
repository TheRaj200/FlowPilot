import { Readable } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { readBody } from './website.ts'

function message(chunks: Buffer[], encoding = 'identity') {
  const input = Readable.from(chunks)
  return Object.assign(input, { headers: { 'content-encoding': encoding } }) as unknown as IncomingMessage
}

it('caps both buffered bytes and decompressed content', async () => {
  const small = Buffer.from('bounded HTML')
  expect(await readBody(message([gzipSync(small)], 'gzip'), 512)).toEqual(small)
  await expect(readBody(message([small, small]), small.length)).rejects.toThrow('TOO_LARGE')
  await expect(readBody(message([gzipSync(Buffer.alloc(4096))], 'gzip'), 512)).rejects.toThrow('INVALID_OR_LARGE_BODY')
})
