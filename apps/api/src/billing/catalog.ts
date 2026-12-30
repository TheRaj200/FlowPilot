import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { BillingPlan } from '@flowpilot/database/billing'
import { defaults, offer, offerId, offerInput, revision, type Offer } from '@flowpilot/shared/billing'
import { BillingError } from './gateway.ts'

const normalize = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const reserved = new Set(defaults.map(item => normalize(item.name)))
const CACHE_TTL_MS = 10_000
let cachedOffers: { at: number; items: Offer[] } | null = null
let inflightCatalog: Promise<Offer[]> | null = null

async function loadAllOffers(): Promise<Offer[]> {
  if (!process.env.VITEST && cachedOffers && Date.now() - cachedOffers.at < CACHE_TTL_MS) {
    return cachedOffers.items
  }
  inflightCatalog ??= (async () => {
    const entries = new Map(defaults.map(item => [item.id, item]))
    for (const row of await BillingPlan.find().lean()) entries.set(row._id, offer.parse({ ...row, id: row._id }))
    const items = [...entries.values()].sort((a, b) => a.amount - b.amount || a.name.localeCompare(b.name))
    if (!process.env.VITEST) cachedOffers = { at: Date.now(), items }
    return items
  })().finally(() => { inflightCatalog = null })
  return inflightCatalog
}

// The assignment tiers work on a fresh database. Overrides take precedence from their first edit.
export async function catalog(admin = false) {
  const items = await loadAllOffers()
  return items.filter(row => admin || row.visible)
}

export async function quote(id: string, version: number): Promise<Offer> {
  const selected = (await catalog()).find(row => row.id === id)
  if (!selected?.amount || selected.version !== version) throw new BillingError('PRICE_CHANGED')
  return selected
}

async function save(actor: string, raw: unknown, target?: string) {
  const parsed = (target ? offerInput.extend({ version: revision }) : offerInput).safeParse(raw)
  if (!parsed.success) throw new BillingError('INVALID_PLAN', 400)
  const input = offerInput.strip().parse(parsed.data)
  const id = target ?? 'plan_' + randomBytes(12).toString('hex')
  const base = defaults.find(item => item.id === id)
  if (base && (base.id === 'Free' || !input.visible || base.name !== input.name || base.ai !== input.ai ||
      base.minInterval !== input.minInterval || base.siteLimit !== input.siteLimit || base.priority !== input.priority)) {
    throw new BillingError('PLAN_PROTECTED', 400)
  }
  const nameKey = normalize(input.name)
  if (!base && reserved.has(nameKey)) throw new BillingError('PLAN_NAME_TAKEN')
  const version = target ? revision.parse('version' in parsed.data && parsed.data.version) : 0
  const row = { ...input, nameKey, editedBy: actor, version: version + 1 }
  try {
    if (!target) await BillingPlan.create({ ...row, _id: id })
    else {
      const result = await BillingPlan.updateOne({ _id: id, version }, { $set: row },
        { upsert: Boolean(base && version === 1), runValidators: true })
      if (!result.matchedCount && !result.upsertedCount) throw new BillingError('PLAN_CONFLICT')
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 11000) {
      throw new BillingError(base ? 'PLAN_CONFLICT' : 'PLAN_NAME_TAKEN')
    }
    throw error
  }
  cachedOffers = null
  return catalog(true)
}

// Mounted after the session and admin-role middleware.
export function adminPlans() {
  const router = Router()
  router.get('/', async (_req, res) => { res.json({ data: await catalog(true) }) })
  router.post('/', async (req, res) => { res.status(201).json({ data: await save(res.locals.actor.id, req.body) }) })
  router.patch('/:id', async (req, res) => {
    const id = offerId.safeParse(req.params.id)
    if (!id.success) throw new BillingError('INVALID_PLAN', 400)
    res.json({ data: await save(res.locals.actor.id, req.body, id.data) })
  })
  return router
}
