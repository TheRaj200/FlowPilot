import { categories, report, weights, type Category, type Finding, type PageFacts, type Sample } from '@flowpilot/shared/audits'

type Observations = { pages: PageFacts[]; links: Sample[]; robots: Sample; sitemap: Sample }

export function scoreAudit(observed: Observations) {
  const issues: Finding[] = []
  const checks: Record<Category, boolean[]> = { SEO: [], Performance: [], Accessibility: [], Crawlability: [] }
  function check(category: Category, passed: boolean, url: string, severity: Finding['severity'], title: string, evidence: string) {
    checks[category].push(passed)
    if (!passed) issues.push({ id: 'issue-' + (issues.length + 1), category, severity, url, title, evidence })
  }

  for (const page of observed.pages) {
    const { url, headings, responseMs, bytes } = page
    check('SEO', Boolean(page.title), url, 'high', 'Missing page title', 'No non-empty title tag.')
    check('SEO', Boolean(page.description), url, 'medium', 'Missing meta description', 'No description text in the page metadata.')
    check('SEO', headings[0] === 1, url, 'medium', 'Review the main heading', 'Found ' + headings[0] + ' H1 headings.')
    check('Performance', responseMs <= 1500, url, 'medium', 'Slow HTML response', responseMs + ' ms, above the 1,500 ms target.')
    check('Performance', bytes <= 512 * 1024, url, 'medium', 'Large HTML document', Math.ceil(bytes / 1024) + ' KiB, above the 512 KiB target.')
    if (page.images) check('Accessibility', page.missingAlt === 0, url, 'high', 'Missing image alternatives',
      'Missing alt attribute on ' + page.missingAlt + ' of ' + page.images + (page.images === 1 ? ' image.' : ' images.'))
    if (headings.some(Boolean)) check('Accessibility', page.headingSkips === 0, url, 'medium', 'Heading levels skipped',
      page.headingSkips + (page.headingSkips === 1 ? ' jump' : ' jumps') + ' in the heading outline.')
    check('Crawlability', page.https, url, 'high', 'Page uses HTTP', 'The final page was served without HTTPS.')
    check('Crawlability', page.status >= 200 && page.status < 300, url, 'high', 'Page request failed', 'HTTP ' + page.status)
  }
  check('SEO', observed.pages.some(page => page.structuredData), observed.pages[0].url, 'low',
    'No Schema.org markup detected', 'Checked the sampled HTML for JSON-LD, microdata and RDFa.')
  for (const link of observed.links) {
    if (link.status !== null && ![401, 403, 429].includes(link.status) && link.status >= 400) {
      check('Crawlability', false, link.url, 'high', 'Internal link failed', 'HTTP ' + link.status)
    }
  }
  for (const [file, result] of [['robots.txt', observed.robots], ['Sitemap', observed.sitemap]] as const) {
    if (result.status !== null && ![401, 403, 429].includes(result.status)) {
      check('Crawlability', !result.reason, result.url, 'low', file + ' unavailable', result.reason ?? '')
    }
  }
  const summary = categories.map(name => {
    const total = checks[name].length
    const passed = checks[name].filter(Boolean).length
    return { name, passed, total, score: total ? Math.round(passed * 100 / total) : null }
  })
  const weight = summary.reduce((sum, item) => sum + (item.total ? weights[item.name] : 0), 0)
  const score = Math.round(summary.reduce((sum, item) => sum + (item.score ?? 0) * weights[item.name], 0) / weight)
  const priority = { high: 0, medium: 1, low: 2 }
  issues.sort((a, b) => priority[a.severity] - priority[b.severity])
  return report.parse({ ...observed, version: 1, categories: summary, score, issues })
}
