import { Website } from '@flowpilot/database/websites'
import { User } from '@flowpilot/database/accounts'
import { verifyWebsite, websiteUrl } from '@flowpilot/network/website'
import { plans, supportsSchedule } from '@flowpilot/shared/plans'
import type { Account } from '@flowpilot/shared/accounts'
import type { WebsiteInput, WebsiteChange } from '@flowpilot/shared/websites'

export class SiteConflict extends Error {
  status: number
  constructor(code: string, status = 409) {
    super(code)
    this.status = status
  }
}

function checkInterval(actor: Account, interval: number) {
  const plan = plans.find(candidate => candidate.name === actor.plan)!
  if (!supportsSchedule(plan, interval)) throw new SiteConflict('INTERVAL_NOT_ALLOWED', 403)
  return plan
}

async function ensureCurrent(actor: Account) {
  // A live check may take several seconds. Recheck the account before saving its result.
  const active = await User.exists({ _id: actor.id, disabledAt: null, plan: actor.plan })
  if (!active) throw new SiteConflict('ACCOUNT_CHANGED')
}

function view(site: InstanceType<typeof Website>) {
  return {
    id: site.id, url: site.url, intervalMinutes: site.intervalMinutes, paused: site.paused,
    verifiedAt: site.verifiedAt.toISOString(), version: site.get('version'),
  }
}

export async function listSites(actor: Account) {
  const sites = await Website.find({ ownerId: actor.id }).sort({ slot: 1 })
  return sites.map(view)
}

async function nextSlot(ownerId: string, limit: number | null) {
  const last = await Website.findOne({ ownerId }).sort({ slot: -1 }).select('slot').lean()
  const slot = (last?.slot ?? 0) + 1
  if (limit !== null && slot > limit) throw new SiteConflict('SITE_LIMIT')
  return slot
}

function duplicateKey(error: unknown) {
  if (error instanceof Error && 'code' in error && error.code === 11000 && 'keyPattern' in error) {
    const fields = error.keyPattern as Record<string, number>
    if (fields.url) return 'url'
    if (fields.slot) return 'slot'
  }
  return null
}

export async function addSite(actor: Account, input: WebsiteInput) {
  const { siteLimit } = checkInterval(actor, input.intervalMinutes)
  const ownerId = actor.id
  const url = websiteUrl(input.url).href
  if (await Website.exists({ ownerId, url })) throw new SiteConflict('DUPLICATE_SITE')
  let slot = await nextSlot(ownerId, siteLimit)
  await verifyWebsite(url)
  await ensureCurrent(actor)
  // The unique (ownerId, slot) index arbitrates concurrent creates on standalone MongoDB.
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      return view(await Website.create({ ownerId, slot, url, intervalMinutes: input.intervalMinutes }))
    } catch (error) {
      const key = duplicateKey(error)
      if (key === 'url') throw new SiteConflict('DUPLICATE_SITE')
      if (key !== 'slot') throw error
      slot = await nextSlot(ownerId, siteLimit)
    }
  }
  throw new SiteConflict('SITE_CHANGED')
}

export async function updateSite(actor: Account, id: string, input: WebsiteChange) {
  const filter = { _id: id, ownerId: actor.id }
  const old = await Website.findOne(filter)
  if (!old) throw new SiteConflict('SITE_NOT_FOUND', 404)
  if (old.get('version') !== input.version) throw new SiteConflict('SITE_CHANGED')

  const editing = 'url' in input
  const intervalMinutes = editing ? input.intervalMinutes : old.intervalMinutes
  const paused = editing ? old.paused : input.paused
  if (editing || !paused) {
    const plan = checkInterval(actor, intervalMinutes)
    if (!paused && plan.siteLimit !== null && old.slot > plan.siteLimit) throw new SiteConflict('SITE_LIMIT')
  }
  const url = editing ? websiteUrl(input.url).href : old.url
  const recheck = url !== old.url || (old.paused && !paused)
  if (recheck) {
    await verifyWebsite(url)
    await ensureCurrent(actor)
  }

  try {
    const site = await Website.findOneAndUpdate({ ...filter, version: input.version }, {
      $set: { url, intervalMinutes, paused, verifiedAt: recheck ? new Date() : old.verifiedAt },
      $inc: { version: 1 },
    }, { returnDocument: 'after', runValidators: true })
    if (!site) throw new SiteConflict('SITE_CHANGED')
    return view(site)
  } catch (error) {
    if (duplicateKey(error) === 'url') throw new SiteConflict('DUPLICATE_SITE')
    throw error
  }
}
