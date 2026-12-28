import { describe, expect, it } from 'vitest'
import request from 'supertest'
import { planSchema } from '@flowpilot/shared/plans'
import { createApp } from './app.ts'

describe('public API', () => {
  const app = createApp()

  it('reports process health separately from database readiness', async () => {
    await request(app).get('/api/v1/health').expect(200, { status: 'ok' })
    await request(app).get('/api/v1/ready').expect(503, { database: 'unavailable' })
    await request(createApp(() => true)).get('/api/v1/ready')
      .expect('Cache-Control', 'no-store').expect(200, { database: 'connected' })
  })

  it('returns the complete plan contract with a JSON-safe unlimited tier', async () => {
    const response = await request(app).get('/api/v1/plans').expect(200)
    const catalog = planSchema.array().parse(response.body.data)
    expect(catalog.map(p => [p.name, p.siteLimit, p.minInterval, p.ai, p.priority])).toEqual([
      ['Free', 1, 1440, false, false],
      ['Pro', 10, 60, true, false],
      ['Business', null, 15, true, true],
    ])
  })

  it('keeps missing API routes separate from frontend navigation', async () => {
    const response = await request(app).get('/api/unknown').expect(404)
    expect(response.body.error.code).toBe('NOT_FOUND')
    expect(response.headers['x-powered-by']).toBeUndefined()
  })

  it('does not expose internal errors', async () => {
    const unavailable = createApp(() => { throw new Error('internal details') })
    const response = await request(unavailable).get('/api/v1/ready').expect(500)
    expect(response.body.error.code).toBe('INTERNAL_ERROR')
    expect(response.text).not.toContain('internal details')
  })
})
