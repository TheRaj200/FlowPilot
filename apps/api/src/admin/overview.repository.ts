import { User } from '@flowpilot/database/accounts'
import { AuditRun } from '@flowpilot/database/audits'
import { BillingOrder } from '@flowpilot/database/billing'
import { Website } from '@flowpilot/database/websites'

type OrderFacet = {
  totals: Array<{ revenue: number; orders: number }>
  month: Array<{ revenue: number }>
  byPlan: Array<{ _id: string; revenue: number; orders: number }>
  daily: Array<{ _id: string; revenue: number; orders: number }>
}

type UserFacet = {
  counts: Array<{ totalUsers: number; activeUsers: number; disabledUsers: number; mrr: number }>
  byPlan: Array<{ _id: string; count: number }>
}

type AuditFacet = {
  byStatus: Array<{ _id: string; count: number; avgScore: number | null }>
  daily: Array<{ _id: string; count: number }>
}

export async function fetchOverviewSnapshot(monthStart: Date, sevenDaysStart: Date, now: Date) {
  const [
    [orderStats],
    refundedOrders,
    recentOrders,
    [userStats],
    recentUsers,
    [siteStats],
    [auditStats],
  ] = await Promise.all([
    BillingOrder.aggregate<OrderFacet>([
      { $match: { status: 'paid' } },
      { $project: { amount: '$offer.amount', plan: '$offer.name', paidAt: { $ifNull: ['$paidAt', '$updatedAt'] } } },
      {
        $facet: {
          totals: [{ $group: { _id: null, revenue: { $sum: '$amount' }, orders: { $sum: 1 } } }],
          month: [{ $match: { paidAt: { $gte: monthStart } } }, { $group: { _id: null, revenue: { $sum: '$amount' } } }],
          byPlan: [{ $group: { _id: '$plan', revenue: { $sum: '$amount' }, orders: { $sum: 1 } } }],
          daily: [
            { $match: { paidAt: { $gte: sevenDaysStart } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt' } }, revenue: { $sum: '$amount' }, orders: { $sum: 1 } } },
          ],
        },
      },
    ]),
    BillingOrder.countDocuments({ status: 'refunded' }),
    BillingOrder.find({ status: { $in: ['paid', 'refunded'] } })
      .sort({ paidAt: -1, createdAt: -1 })
      .limit(5)
      .populate<{ ownerId: { email?: string; name?: string } | null }>('ownerId', 'email name')
      .lean(),
    User.aggregate<UserFacet>([
      { $match: { role: { $ne: 'admin' } } },
      {
        $facet: {
          counts: [{
            $group: {
              _id: null,
              totalUsers: { $sum: 1 },
              activeUsers: { $sum: { $cond: [{ $eq: ['$disabledAt', null] }, 1, 0] } },
              disabledUsers: { $sum: { $cond: [{ $ne: ['$disabledAt', null] }, 1, 0] } },
              mrr: {
                $sum: {
                  $cond: [
                    { $and: [{ $eq: ['$disabledAt', null] }, { $gt: ['$membership.endsAt', now] }] },
                    { $ifNull: ['$membership.offer.amount', 0] },
                    0,
                  ],
                },
              },
            },
          }],
          byPlan: [{ $group: { _id: '$plan', count: { $sum: 1 } } }],
        },
      },
    ]),
    User.find({ role: { $ne: 'admin' } }).sort({ createdAt: -1 }).limit(5).lean(),
    Website.aggregate<{ totalWebsites: number; activeWebsites: number }>([{
      $group: {
        _id: null,
        totalWebsites: { $sum: 1 },
        activeWebsites: { $sum: { $cond: [{ $eq: ['$paused', false] }, 1, 0] } },
      },
    }]),
    AuditRun.aggregate<AuditFacet>([
      {
        $facet: {
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 }, avgScore: { $avg: '$score' } } }],
          daily: [
            { $match: { createdAt: { $gte: sevenDaysStart } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
          ],
        },
      },
    ]),
  ])

  return {
    orderStats,
    refundedOrders,
    recentOrders,
    userStats,
    recentUsers,
    totalWebsites: siteStats?.totalWebsites ?? 0,
    activeWebsites: siteStats?.activeWebsites ?? 0,
    auditStats,
  }
}
