import { describe, expect, it } from 'vitest'
import { WebsiteError, type readPublic } from '@flowpilot/network/website'
import { crawl, reason } from './crawl.ts'

const origin = 'https://www.apple.com'
const home = '<title>Test</title><meta name="description" content="Page description"><h1>Home</h1>'
const robots = 'User-agent: *\nDisallow: /blocked'
const map = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'
function fixtures(pages: Record<string, string | number>, redirect?: string) {
  const calls: string[] = []
  const files: Record<string, string | number> = { '/robots.txt': robots, '/sitemap.xml': map, ...pages }
  const download: typeof readPublic = async (input, options) => {
    const url = new URL(input)
    const signal = new AbortController().signal
    await options.before(url, signal)
    calls.push(url.pathname)
    if (redirect && url.pathname === '/via') await options.before(new URL(redirect, input), signal)
    const file = files[url.pathname] ?? 404
    return {
      url, status: typeof file === 'number' ? file : 200, responseMs: url.pathname === '/slow' ? 1600 : 200,
      type: url.pathname === '/robots.txt' ? 'text/plain' : 'text/html',
      body: Buffer.from(typeof file === 'string' ? file : ''),
    }
  }
  return { calls, download }
}

describe('bounded HTML audit', () => {
  it('scores the actual sample, respecting robots and omitting duplicate and external URLs', async () => {
    const { calls, download } = fixtures({
      '/': home + '<img alt="" src="/decor"><img src="/missing"><h3>Jump</h3>' +
        '<a href="/slow#here"></a><a href="/slow"></a><a href="/blocked"></a><a href="/missing"></a>' +
        '<a href="https://www.microsoft.com/"></a><a href="/via"></a><a href="/extra"></a><a href="/sixth"></a>',
      '/slow': home + '<script type="application/ld+json">{"@context":"https://schema.org"}</script>',
      '/extra': '<h1>Extra</h1>',
    }, '/blocked')
    const result = await crawl(origin, download, 0)
    expect(calls).toEqual(['/robots.txt', '/', '/sitemap.xml', '/slow', '/missing', '/via', '/extra'])
    expect(result.pages).toHaveLength(3)
    expect(result.pages[0]).toMatchObject({ images: 2, missingAlt: 1, headingSkips: 1, headings: [1, 0, 1, 0, 0, 0] })
    expect(result.pages[1].structuredData).toBe(true)
    expect(result.links).toHaveLength(5)
    expect(result.links.filter(item => item.reason === 'Blocked by robots.txt.')).toHaveLength(2)
    expect(result.issues.map(item => item.title)).toEqual(expect.arrayContaining([
      'Internal link failed', 'Slow HTML response', 'Missing page title', 'Missing meta description',
    ]))
    expect(result.categories.map(item => item.score)).toEqual([80, 83, 50, 89])
    expect(result.score).toBe(77)
  })

  it('distinguishes SVG labels from page titles and preserves decorative image alternatives', async () => {
    const { download } = fixtures({ '/': '<h1>Home</h1><h3>News</h3><svg><title>Logo</title></svg><img alt="">' })
    const result = await crawl(origin, download, 0)
    expect(result.pages[0]).toMatchObject({ title: '', images: 1, missingAlt: 0 })
    expect(result.issues.map(item => item.title)).toContain('Missing page title')
    expect(result.issues.map(item => item.evidence)).toContain('1 jump in the heading outline.')
  })

  it('allows a missing robots file and includes at most six HTML pages', async () => {
    const files: Record<string, string | number> = { '/robots.txt': 404, '/': home }
    for (let i = 1; i <= 9; i++) {
      files['/'] += '<a href="/' + i + '">page</a>'
      files['/' + i] = home
    }
    const { download } = fixtures(files)
    const result = await crawl(origin, download, 0)
    expect(result.pages).toHaveLength(6)
    expect(result.robots.status).toBe(404)
  })

  it('excludes unmeasured categories and never invents a zero for blocked homepages', async () => {
    const { download } = fixtures({ '/': '<title>Page</title>' })
    const result = await crawl(origin, download, 0)
    expect(result.categories[2].score).toBeNull()
    expect(result.score).toBe(72)
    for (const policy of [503, 403, 'User-agent: *\nDisallow: /']) {
      const blocked = fixtures({ '/robots.txt': policy, '/': home })
      await expect(crawl(origin, blocked.download, 0)).rejects.toThrow('ROBOTS_')
      expect(blocked.calls).toEqual(['/robots.txt'])
    }
    expect(reason(new WebsiteError('HTTP_403'))).toBe('HTTP 403')
    const down = fixtures({ '/': 503 })
    await expect(crawl(origin, down.download, 0)).rejects.toThrow('HTTP_503')
  })

  it('checks the submitted page after the homepage, omits query data and skips cross-origin redirects', async () => {
    const { download } = fixtures({ '/': home + '<a href="/via">go</a>', '/mac': home }, 'https://www.microsoft.com/')
    const result = await crawl(origin + '/mac?private=abc', download, 0)
    expect(result.pages[1].url).toBe(origin + '/mac')
    expect(result.links[1].reason).toMatch(/allowed site/)
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it('stops sampling on a rate limit and validates sitemap contents', async () => {
    const { download, calls } = fixtures({
      '/': home + '<a href="/one">1</a><a href="/two">2</a>', '/one': 429, '/sitemap.xml': home,
    })
    const result = await crawl(origin, download, 0)
    expect(result.links).toHaveLength(1)
    expect(calls).not.toContain('/two')
    expect(result.sitemap.reason).toMatch(/XML/)
  })
})
