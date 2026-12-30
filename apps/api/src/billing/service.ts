import { randomBytes } from 'node:crypto'
import { User } from '@flowpilot/database/accounts'
import { BillingOrder } from '@flowpilot/database/billing'
import { freshAccount, setMembership, withAccountWrite } from '@flowpilot/database/membership'
import { Website } from '@flowpilot/database/websites'
import { offer, isUpgrade, renewalWindow } from '@flowpilot/shared/billing'
import { BillingError, type Gateway, type Result } from './gateway.ts'
import { catalog, quote } from './catalog.ts'
import type { SendPurchase, PurchaseNotice } from '../mail/brevo.ts'

export function plusMonth(start: Date) {
  const target = new Date(start)
  target.setUTCDate(1)
  target.setUTCMonth(target.getUTCMonth() + 1)
  const last = new Date(target)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  target.setUTCDate(Math.min(start.getUTCDate(), last.getUTCDate()))
  return target
}

export async function billingInfo(owner: string, gateway?: Gateway) {
  const { ownerId } = Website.castObject({ ownerId: owner })
  const [rawUser, pending, offers, payments, [siteCounts]] = await Promise.all([
    User.findById(owner).select('-passwordHash -reset').orFail(),
    BillingOrder.findOne({ ownerId: owner, open: true }).lean(),
    catalog(),
    BillingOrder.find({ ownerId: owner, status: { $in: ['paid', 'refunded'] } }).sort({ createdAt: -1 }).limit(25).lean(),
    Website.aggregate<{ sites: number; active: number }>([
      { $match: { ownerId } },
      { $group: { _id: null, sites: { $sum: 1 }, active: { $sum: { $cond: [{ $eq: ['$paused', false] }, 1, 0] } } } },
    ]),
  ])
  const user = await freshAccount(rawUser)
  const sites = siteCounts?.sites ?? 0
  const active = siteCounts?.active ?? 0
  return {
    provider: gateway && (!pending || pending.provider === gateway.provider) ? gateway.provider : 'unavailable',
    usage: { sites, active },
    receipts: payments.map(row => ({
      orderId: String(row._id), paymentId: row.paymentId ?? null, plan: row.offer.name, amount: row.offer.amount,
      status: row.status, provider: row.provider, paidAt: row.paidAt ?? (row.status === 'paid' ? row.updatedAt : row.createdAt),
      endsAt: row.endsAt ?? null,
    })),
    plan: user.plan, membership: user.membership ?? null, catalog: offers,
    pending: pending ? { orderId: String(pending._id), offer: pending.offer, status: pending.status } : null,
  }
}

export function begin(owner: string, gateway: Gateway, id: string, version: number) {
  return withAccountWrite(owner, async user => {
    if (user.disabledAt) throw new BillingError('FORBIDDEN', 403)
    const pending = await BillingOrder.findOne({ ownerId: owner, open: true })
    if (pending) {
      if (pending.provider !== gateway.provider || pending.offer.id !== id || pending.offer.version !== version ||
          pending.status === 'authorized') throw new BillingError('BILLING_CHANGED')
      return { orderId: pending.id, offer: pending.offer, keyId: gateway.keyId }
    }
    const selected = await quote(id, version)
    const current = user.membership
    if (current && selected.id === current.offer.id) {
      if (current.endRequested) throw new BillingError('END_SCHEDULED')
      if (current.endsAt.getTime() - Date.now() > renewalWindow) throw new BillingError('RENEWAL_EARLY')
    } else if (current && !isUpgrade(current.offer, selected)) {
      throw new BillingError('WAIT_FOR_EXPIRY')
    }
    const orderId = await gateway.create(selected.amount)
    await BillingOrder.create({ _id: orderId, ownerId: owner, provider: gateway.provider, offer: selected })
    return { orderId, offer: selected, keyId: gateway.keyId }
  })
}

type Action =
  | { type: 'demo'; success: boolean }
  | { type: 'verify'; paymentId: string; signature: string }
  | { type: 'cancel' | 'undo' | 'discard' | 'refresh' }
  | { type: 'webhook'; failed: boolean }

export async function reconcile(owner: string, gateway: Gateway, id: string, action: Action, sendPurchase?: SendPurchase) {
  let paidNotice: PurchaseNotice | undefined
  await withAccountWrite(owner, async user => {
    if (user.disabledAt && action.type !== 'webhook') throw new BillingError('FORBIDDEN', 403)
    const order = await BillingOrder.findOne({ _id: id, ownerId: owner, provider: gateway.provider })
    if (!order) throw new BillingError('BILLING_CHANGED')
    const current = user.membership
    if (action.type === 'cancel' || action.type === 'undo') {
      if (current?.orderId !== id || order.open || await BillingOrder.exists({ ownerId: owner, open: true })) {
        throw new BillingError('BILLING_CHANGED')
      }
      // The existing expiry sweep applies Free limits only once paid access ends.
      await User.updateOne({ _id: user.id, 'membership.orderId': id, writeLease: user.writeLease },
        { $set: { 'membership.endRequested': action.type === 'cancel' } })
      return
    }
    if (action.type === 'verify' && !gateway.verifyCheckout?.(id, action.paymentId, action.signature)) {
      throw new BillingError('BAD_SIGNATURE', 400)
    }
    if (action.type === 'demo' && gateway.provider !== 'demo') throw new BillingError('FORBIDDEN', 403)
    if (!order.open && (action.type === 'discard' || action.type === 'demo')) throw new BillingError('BILLING_CHANGED')

    let result: Result
    if (action.type === 'demo') {
      result = action.success ? { status: 'paid', paymentId: 'pay_' + randomBytes(12).toString('hex') } : { status: 'failed' }
    } else {
      result = await gateway.read(id, order.offer.amount)
    }
    if (result.status === 'refunded') {
      if (current?.orderId === id) await setMembership(user, null)
      order.set({ status: 'refunded', open: false, paymentId: result.paymentId })
    } else if (!order.open) {
      // A late collection on a discarded order requires review, never a second entitlement.
      if (order.status === 'cancelled' && result.status === 'paid') {
        await order.set({ status: 'review', paymentId: result.paymentId }).save()
      }
      return
    } else if (result.status === 'paid') {
      const renew = current?.offer.id === order.offer.id
      const endsAt = current?.orderId === id ? current.endsAt : plusMonth(renew ? current.endsAt : new Date())
      // Mark the grant with the order ID before closing the order. A retry after a crash
      // between these writes sees the same ID and cannot add an extra month.
      if (current?.orderId !== id) {
        await setMembership(user, { orderId: id, offer: offer.parse(order.offer), endsAt })
      }
      order.set({ status: 'paid', paymentId: result.paymentId, paidAt: new Date(), endsAt, open: false })
      paidNotice = {
        email: user.email,
        name: user.name ?? null,
        plan: order.offer.name,
        amount: order.offer.amount,
        orderId: id,
        paymentId: result.paymentId,
        endsAt,
      }
    } else if (result.status === 'authorized') {
      order.status = 'authorized'
    } else if (action.type === 'discard') {
      order.set({ status: 'cancelled', open: false })
    } else if (result.status === 'failed' || (action.type === 'webhook' && action.failed)) {
      order.status = 'failed'
    }
    await order.save()
  })
  if (paidNotice && sendPurchase) {
    await sendPurchase(paidNotice).catch(error => {
      console.error('Purchase email failed:', error instanceof Error ? error.message : error)
    })
  }
}
