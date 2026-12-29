import { loadBuffer } from 'cheerio'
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

export function parsePage(url: URL, body: Buffer, status: number, responseMs: number) {
  const $ = loadBuffer(body)
  const headings = [0, 0, 0, 0, 0, 0]
  let previous = 0
  let headingSkips = 0
  $('h1,h2,h3,h4,h5,h6').each((_, node) => {
    const level = Number(node.name.slice(1))
    headings[level - 1]++
    if (level > previous + 1) headingSkips++
    previous = level
  })

  let structuredData = $('[itemtype*="schema.org/"],[vocab*="schema.org"]').length > 0
  $('script[type="application/ld+json"]').each((_, node) => {
    if (structuredData) return
    try { structuredData = schemaContext(JSON.parse($(node).text())) } catch { /* Ignore malformed blocks. */ }
  })
  const facts: PageFacts = {
    url: displayUrl(url), status, responseMs, bytes: body.byteLength, https: url.protocol === 'https:',
    title: $('head > title').first().text().trim().replace(/\s+/g, ' ').slice(0, 240),
    description: ($('meta[name="description" i]').first().attr('content') ?? '').trim().slice(0, 400),
    headings, headingSkips, images: $('img').length, missingAlt: $('img:not([alt])').length, structuredData,
  }
  const links = new Set<string>()
  const base = URL.parse($('base[href]').first().attr('href') ?? '', url) ?? url
  $('a[href]').each((_, node) => {
    if (links.size >= 50) return false
    const href = $(node).attr('href')?.trim()
    if (!href || href.startsWith('#') || $(node).is('[download], [rel~="nofollow" i]')) return
    const next = URL.parse(href, base)
    if (!next || next.origin !== url.origin || next.username || next.password ||
        next.pathname === url.pathname || next.search || next.href.length > 2048) return
    if (/\.(?:pdf|zip|gz|png|jpe?g|gif|svg|webp|mp[34]|json|xml|css|js|docx?)$/i.test(next.pathname)) return
    if (/\/(?:logout|sign-?out|login|cart|checkout|unsubscribe)(\/|$)/i.test(next.pathname)) return
    links.add(displayUrl(next))
    return
  })
  return { facts, links: [...links] }
}
