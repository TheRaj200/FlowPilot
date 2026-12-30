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

export function candidate(href: string, url: URL, base = url) {
  const next = URL.parse(href, base)
  if (!next || next.origin !== url.origin || next.username || next.password ||
      next.pathname === url.pathname || next.search || next.href.length > 2048) return null
  if (/\.(?:pdf|zip|gz|png|jpe?g|gif|svg|webp|mp[34]|json|xml|css|js|docx?)$/i.test(next.pathname)) return null
  if (/\/(?:logout|sign-?out|login|cart|checkout|unsubscribe)(\/|$)/i.test(next.pathname)) return null
  return displayUrl(next)
}

function labelInside(node: Tree.Element): boolean {
  const stack = [...node.childNodes]
  while (stack.length) {
    const child = stack.pop()!
    if ('value' in child && child.value.trim()) return true
    if ('tagName' in child) {
      if (child.attrs.some(a => a.name === 'alt' && a.value.trim())) return true
      for (const nested of child.childNodes) stack.push(nested)
    }
  }
  return false
}

function hasWrappingLabel(node: Tree.Element) {
  for (let parent = node.parentNode; parent && 'tagName' in parent; parent = parent.parentNode) {
    if (parent.tagName === 'label') return labelInside(parent)
    if (parent.tagName === 'form') break
  }
  return false
}

export function parsePage(url: URL, body: Buffer, status: number, responseMs: number, rendered = false) {
  const document = parse(rendered ? body.toString('utf8') : decodeBuffer(body, { defaultEncoding: 'windows-1252' }))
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
  let canonical: string | null = null
  let root = false
  let noindex = false
  let scripts = 0
  let styles = 0
  let buttons = 0
  let unlabeledButtons = 0
  let inputs = 0
  const labels = new Set<string>()
  const pendingLabels: string[] = []
  const og = new Set<string>()
  for (const node of elements(document)) {
    const tag = node.tagName
    const attr = (key: string) => node.attrs.find(item => item.name === key)?.value
    if (['root', 'app', '__next', '__nuxt'].includes(attr('id') ?? '')) root = true
    if (tag === 'script' && attr('src')) scripts++
    if (tag === 'link') {
      const rel = attr('rel')?.toLowerCase().split(/\s+/)
      if (rel?.includes('stylesheet')) styles++
      if (rel?.includes('canonical') && attr('href')) {
        const target = URL.parse(attr('href')!, url)
        if (target && /^https?:$/.test(target.protocol)) canonical = displayUrl(target).slice(0, 2048)
      }
    }
    if (tag === 'meta') {
      if (attr('name')?.toLowerCase() === 'robots' && /\b(noindex|none)\b/i.test(attr('content') ?? '')) noindex = true
      if (attr('property') && attr('content')?.trim()) og.add(attr('property')!.toLowerCase())
    }
    if (tag === 'label' && attr('for') && labelInside(node)) labels.add(attr('for')!)
    const named = attr('aria-label')?.trim() || attr('aria-labelledby')?.trim() || attr('title')?.trim()
    if (tag === 'button' && attr('aria-hidden') !== 'true') {
      buttons++
      if (!named && !labelInside(node)) unlabeledButtons++
    }
    if (['input', 'textarea', 'select'].includes(tag) && !/^(hidden|button|submit|reset|image)$/i.test(attr('type') ?? '')) {
      inputs++
      if (!named && !hasWrappingLabel(node)) pendingLabels.push(attr('id') ?? '')
    }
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
    const next = candidate(href, url, base)
    if (next) links.add(next)
  }
  facts.metadata = { canonical, noindex, openGraph: og.has('og:title') && og.has('og:description'),
    scripts, styles, internal: links.size, buttons, unlabeledButtons, inputs,
    unlabeledInputs: pendingLabels.filter(id => !labels.has(id)).length }
  const shell = scripts > 0 && !links.size && (root || (!images && !headings.slice(1).some(Boolean)))
  facts.source = shell ? 'limited' : 'html'
  return { facts, links: [...links], shell }
}
