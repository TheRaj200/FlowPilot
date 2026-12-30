import type { RequestHandler } from 'express'
import { getAdminOverview } from './overview.service.ts'

export const overviewController: RequestHandler = async (_req, res) => {
  try {
    res.json({ data: await getAdminOverview() })
  } catch {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Could not load overview metrics.' } })
  }
}
