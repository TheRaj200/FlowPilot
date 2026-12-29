import { decodeBuffer } from 'encoding-sniffer'
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import type { PageFacts } from '@flowpilot/shared/audits'

export function displayUrl(url: URL) {
  return url.origin + url.pathname
}

function schemaContext(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(schemaContext)
  if (!value || typeof value !== 'object') return false
  const context = (value as Record<string, unknown>)['@context']
  return Boolean(context && /https?:\/\/(www\.)?schema\.org\b/i.test(JSON.stringify(context)))
}

// Visit elements in document order without recursing into arbitrarily nested markup.
function* elements(document: Tree.Document) {
  const stack = [...document.childNodes].reverse()
  while (stack.length) {
    const node = stack.pop()!
    if (!('tagName' in node)) continue
    yield node
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i])
  }
}

function textContent(node: Tree.Element) {
  return node.childNodes.map(child => 'value' in child ? child.value : '').join('')
}

export function parsePage(url: URL, body: Buffer, status: number, responseMs: number) {
  const document = parse(decodeBuffer(body, { defaultEncoding: 'windows-1252' }))
  const headings = [0, 0, 0, 0, 0, 0]
  let previous = 0
  let headingSkips = 0
  let images = 0
  let missingAlt = 0
  let structuredData = false
  let title: string | undefined
  let description: string | undefined
  let base: URL | undefined
  const anchors: string[] = []
  for (const node of elements(document)) {
    const tag = node.tagName
    const attr = (key: string) => node.attrs.find(item => item.name === key)?.value
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1])
      headings[level - 1]++
      if (level > previous + 1) headingSkips++
      previous = level
    } else if (tag === 'title' && node.parentNode?.nodeName === 'head') {
      title ??= textContent(node).trim().replace(/\s+/g, ' ').slice(0, 240)
    } else if (tag === 'meta' && attr('name')?.toLowerCase() === 'description') {
      description ??= (attr('content') ?? '').trim().slice(0, 400)
    } else if (tag === 'img') {
      images++
      if (attr('alt') === undefined) missingAlt++
    } else if (tag === 'base' && attr('href') !== undefined) {
      base ??= URL.parse(attr('href')!, url) ?? url
    } else if (tag === 'a') {
      const href = attr('href')?.trim()
      if (href && !href.startsWith('#') && attr('download') === undefined &&
          !/(^|\s)nofollow(\s|$)/i.test(attr('rel') ?? '')) anchors.push(href)
    }
    if (attr('itemtype')?.includes('schema.org/') || attr('vocab')?.includes('schema.org')) structuredData = true
    if (!structuredData && tag === 'script' && attr('type')?.toLowerCase() === 'application/ld+json') {
      try { structuredData = schemaContext(JSON.parse(textContent(node))) } catch { /* Ignore malformed blocks. */ }
    }
  }
  const facts: PageFacts = {
    url: displayUrl(url), status, responseMs, bytes: body.byteLength, https: url.protocol === 'https:',
    title: title ?? '', description: description ?? '', headings, headingSkips, images, missingAlt, structuredData,
  }
  const links = new Set<string>()
  for (const href of anchors) {
    if (links.size >= 50) break
    const next = URL.parse(href, base ?? url)
    if (!next || next.origin !== url.origin || next.username || next.password ||
        next.pathname === url.pathname || next.search || next.href.length > 2048) continue
    if (/\.(?:pdf|zip|gz|png|jpe?g|gif|svg|webp|mp[34]|json|xml|css|js|docx?)$/i.test(next.pathname)) continue
    if (/\/(?:logout|sign-?out|login|cart|checkout|unsubscribe)(\/|$)/i.test(next.pathname)) continue
    links.add(displayUrl(next))
  }
  return { facts, links: [...links] }
}
