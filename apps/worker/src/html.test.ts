import { describe, expect, it } from 'vitest'
import { parsePage } from './html.ts'

const url = new URL('https://example.org/')
const read = (html: string) => parsePage(url, Buffer.from(html), 200, 10)

describe('HTML report evidence', () => {
  it('preserves declared encodings, the first metadata and heading order', () => {
    const { facts } = read(`<meta charset="utf-8"><title>  Café    &amp; चाय </title>
      <meta name="Description" content=" Original "><meta name="description" content="Other">
      <h1>First</h1><div><h3>Second</h3><img alt=""><img></div><h2>Third</h2>
      <template><img><h6>Hidden</h6></template>`)
    expect(facts).toMatchObject({ title: 'Café & चाय', description: 'Original', headings: [1, 1, 1, 0, 0, 0],
      images: 2, missingAlt: 1, headingSkips: 1 })
  })

  it('resolves the first base URL and filters unsafe or duplicate navigation', () => {
    const { links } = read(`<base href="/docs/"><base href="https://other.example/">
      <a href="intro#here">Intro</a><a href="intro">Again</a>
      <a href="secret" rel="tag NoFollow">Private</a><a href="file" download>File</a>
      <a href="#footer">Footer</a><a href="/login">Login</a><a href="../about">About</a>`)
    expect(links).toEqual(['https://example.org/docs/intro', 'https://example.org/about'])
  })

  it('detects structured data even after an invalid script and limits the candidate list', () => {
    const { facts, links } = read(`<script type="application/ld+json">{</script>
      <script type="application/ld+json">[{"@context":"https://schema.org"}]</script>` +
      Array.from({ length: 60 }, (_, n) => '<a href="/page-' + n + '">Page</a>').join(''))
    expect(facts.structuredData).toBe(true)
    expect(links).toHaveLength(50)
    expect(links.at(-1)).toBe('https://example.org/page-49')
    expect(read('<div itemtype="https://schema.org/Article"></div>').facts.structuredData).toBe(true)
  })
})
