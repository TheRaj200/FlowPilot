import { z } from 'zod'

export const categories = ['SEO', 'Performance', 'Accessibility', 'Crawlability'] as const
export type Category = typeof categories[number]
export const weights = { SEO: 30, Performance: 25, Accessibility: 20, Crawlability: 25 }
const measurement = z.number().int().nonnegative()
const percent = measurement.max(100)
export const pageFacts = z.object({
  url: z.string(), status: measurement, https: z.boolean(), responseMs: measurement, bytes: measurement,
  title: z.string(), description: z.string(), headings: z.array(measurement).length(6),
  headingSkips: measurement, images: measurement, missingAlt: measurement, structuredData: z.boolean(),
  source: z.enum(['html', 'rendered', 'limited']).optional(),
  metadata: z.object({
    canonical: z.string().nullable(), noindex: z.boolean(), openGraph: z.boolean(),
    scripts: measurement, styles: measurement, internal: measurement, buttons: measurement,
    unlabeledButtons: measurement, inputs: measurement, unlabeledInputs: measurement,
  }).optional(),
})
export type PageFacts = z.infer<typeof pageFacts>

export const sample = z.object({
  url: z.string(), status: measurement.nullable(), reason: z.string().nullable(),
})
export type Sample = z.infer<typeof sample>

const finding = z.object({
  id: z.string(), category: z.enum(categories), severity: z.enum(['high', 'medium', 'low']),
  url: z.string(), title: z.string(), evidence: z.string(),
})
export type Finding = z.infer<typeof finding>

export const report = z.object({
  version: z.union([z.literal(1), z.literal(2)]), score: percent,
  coverage: z.object({ sitemapUrls: measurement, discoveredPaths: measurement,
    fromSitemap: measurement, limited: z.boolean() }).optional(),
  categories: z.array(z.object({
    name: z.enum(categories), score: percent.nullable(), passed: measurement, total: measurement,
  })),
  issues: z.array(finding), pages: z.array(pageFacts).min(1).max(6),
  links: z.array(sample).max(5), robots: sample, sitemap: sample,
})
export type Report = z.infer<typeof report>

export const runSummary = z.object({
  id: z.string(), url: z.string(), status: z.enum(['queued', 'running', 'completed', 'failed']),
  attempts: measurement, retryAt: z.iso.datetime().nullable(),
  retries: z.array(z.object({ at: z.iso.datetime(), reason: z.string(), retryAt: z.iso.datetime() })),
  createdAt: z.iso.datetime(), finishedAt: z.iso.datetime().nullable(),
  score: percent.nullable(), error: z.string().nullable(),
})
export type RunSummary = z.infer<typeof runSummary>
const plain = (max: number) => z.string().trim().min(3).max(max)
  .refine(value => !/(?:https?:|javascript:|www\.|<[^>]*>|[\r\n])/i.test(value))

export const suggestion = z.strictObject({
  issueId: z.string().regex(/^issue-\d+$/),
  headline: plain(90),
  action: plain(400),
  verify: plain(250),
})
export type Suggestion = z.infer<typeof suggestion>
export const suggestionList = z.array(suggestion).min(1).max(4)
export const suggestions = z.object({
  status: z.enum(['available', 'queued', 'running', 'failed', 'ready']),
  attempts: measurement, retryAt: z.iso.datetime().nullable(), error: z.string().nullable(),
  model: z.string().nullable(), items: z.array(suggestion).max(4),
})
export type Suggestions = z.infer<typeof suggestions>
export const runDetail = runSummary.extend({ report: report.nullable(), suggestions: suggestions.nullable() })
export const history = z.object({
  url: z.string(), paused: z.boolean(), nextRunAt: z.iso.datetime(),
  runs: z.array(runSummary), hasMore: z.boolean(),
})
