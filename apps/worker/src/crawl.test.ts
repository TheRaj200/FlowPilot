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
  it('allows 8 MiB for HTML while keeping smaller limits for other resources', async () => {
    const { download } = fixtures({
      '/': '<div id="root"></div><script src="/app.js"></script>',
      '/about': home,
    })
    const limits: Record<string, number> = {}
    await crawl(origin + '/about', async (input, options) => {
      limits[new URL(input).pathname] = options.maxBytes
      return download(input, options)
    }, 0, async (url, _body, script) => {
      await script(new URL('/app.js', url))
      return null
    })
    expect(limits).toEqual({
      '/': 8 * 1024 * 1024,
      '/about': 8 * 1024 * 1024,
      '/sitemap.xml': 2 * 1024 * 1024,
      '/app.js': 4 * 1024 * 1024,
      '/robots.txt': 512 * 1024,
    })
  })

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
    expect(result.issues.map(issue => issue.title)).toContain('Repeated page title')
    expect(result.categories.map(item => item.score)).toEqual([67, 83, 50, 89])
    expect(result.score).toBe(73)
  })

  it('distinguishes SVG labels from page titles and preserves decorative image alternatives', async () => {
    const { download } = fixtures({ '/': '<h1>Home</h1><h3>News</h3><svg><title>Logo</title></svg><img alt="">' })
    const result = await crawl(origin, download, 0)
    expect(result.pages[0]).toMatchObject({ title: '', images: 1, missingAlt: 0 })
    expect(result.issues.map(item => item.title)).toContain('Missing page title')
    expect(result.issues.map(item => item.evidence)).toContain('1 jump in the heading outline.')
  })

  it('discovers safe same-origin sitemap paths without retrying slash variants or ignoring robots', async () => {
    const loc = ['/', '/about', '/about/', '/cart', '/hidden?token=x', '/blocked', '/contact']
      .map(path => '<url><loc>' + origin + path + '</loc></url>').join('')
    const { download, calls } = fixtures({ '/': home, '/about': home, '/contact': home,
      '/sitemap.xml': '<urlset>' + loc + '<url><loc>https://elsewhere.org/page</loc></url></urlset>' })
    const result = await crawl(origin, download, 0)
    expect(calls).toEqual(['/robots.txt', '/', '/sitemap.xml', '/about', '/contact'])
    expect(result.coverage).toMatchObject({ fromSitemap: 3, discoveredPaths: 3, limited: true })
    expect(result.pages).toHaveLength(3)
    expect(JSON.stringify(result)).not.toContain('token')
  })

  it('measures rendered evidence, retains transport bytes and marks a shell fallback as limited', async () => {
    const shell = home + '<div id="root"></div><script src="/app.js"></script>'
    const { download } = fixtures({ '/': shell })
    const data = await crawl(origin, download, 0, async () =>
      Buffer.from(home + '<button></button><input><img src="/x"><h3>More</h3>'))
    expect(data.pages[0]).toMatchObject({ source: 'rendered', images: 1, bytes: Buffer.byteLength(shell),
      metadata: { unlabeledButtons: 1, unlabeledInputs: 1 } })
    expect(data.issues.map(i => i.title)).toContain('Missing image alternatives')
    const partial = await crawl(origin, download, 0, async () => { throw Error('No browser') })
    expect(partial.coverage?.limited).toBe(true)
    expect(partial.pages[0].source).toBe('limited')
  })

  it('distinguishes nested and explicit labels from empty labels on rendered controls', async () => {
    const shell = '<div id="root"></div><script src="/app.js"></script>'
    const { download } = fixtures({ '/': shell })
    const result = await crawl(origin, download, 0, async () => Buffer.from(
      '<label>Email <span><input></span></label><input id="msg"><label for="msg">Message</label>' +
      '<input id="other"><label for="other"></label><input type="hidden"><button><span>Save</span></button>'))
    expect(result.pages[0]).toMatchObject({ source: 'rendered',
      metadata: { inputs: 3, unlabeledInputs: 1, buttons: 1, unlabeledButtons: 0 } })
    expect(result.issues.map(issue => issue.title)).toContain('Review form labels')
  })

  it('limits the renderer transport to eligible same-origin JavaScript and applies robots rules', async () => {
    const { download, calls } = fixtures({ '/': '<div id="root"></div><script src="/app.js"></script>',
      '/app.js': 'const x = 1' })
    const results: unknown[] = []
    await crawl(origin, download, 0, async (url, _body, script) => {
      for (const path of ['https://elsewhere.org/app.js', '/blocked.js', '/data.json']) {
        results.push(await script(new URL(path, url)).catch(error => error.code))
      }
      return null
    })
    expect(results).toEqual([undefined, 'ROBOTS_BLOCKED', 'OUTSIDE_SITE'])
    expect(calls).toEqual(['/robots.txt', '/', '/sitemap.xml'])
  })

  it('allows a missing or HTML-fallback robots file and includes at most six HTML pages', async () => {
    const files: Record<string, string | number> = { '/robots.txt': 404, '/': home }
    for (let i = 1; i <= 9; i++) {
      files['/'] += '<a href="/' + i + '">page</a>'
      files['/' + i] = home
    }
    const { download } = fixtures(files)
    const result = await crawl(origin, download, 0)
    expect(result.pages).toHaveLength(6)
    expect(result.robots.status).toBe(404)

    const spaResult = await crawl(origin, async (input, options) => {
      const url = new URL(input)
      await options.before(url, new AbortController().signal)
      return { url, status: 200, responseMs: 100, type: 'text/html', body: Buffer.from(url.pathname === '/robots.txt' ? '<!doctype html>' : home) }
    }, 0)
    expect(spaResult.pages).toHaveLength(1)
    expect(spaResult.robots).toMatchObject({ status: 200, reason: 'Returned HTML instead of robots.txt.' })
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
