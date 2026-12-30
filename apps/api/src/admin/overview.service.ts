import { catalog } from '../billing/catalog.ts'
import { fetchOverviewSnapshot } from './overview.repository.ts'

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const OVERVIEW_TTL_MS = 10_000
type OverviewResult = Awaited<ReturnType<typeof buildAdminOverview>>
let cachedOverview: { at: number; data: OverviewResult } | null = null
let inflightOverview: Promise<OverviewResult> | null = null

export async function getAdminOverview(customNow?: Date) {
  if (!customNow && !process.env.VITEST) {
    if (cachedOverview && Date.now() - cachedOverview.at < OVERVIEW_TTL_MS) return cachedOverview.data
    inflightOverview ??= buildAdminOverview(new Date()).then(data => {
      cachedOverview = { at: Date.now(), data }
      return data
    }).finally(() => { inflightOverview = null })
    return inflightOverview
  }
  return buildAdminOverview(customNow ?? new Date())
}

async function buildAdminOverview(now: Date) {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const sevenDaysStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6))

  const [snapshot, offers] = await Promise.all([
    fetchOverviewSnapshot(monthStart, sevenDaysStart, now),
    catalog(true),
  ])

  const orderTotals = snapshot.orderStats?.totals[0] ?? { revenue: 0, orders: 0 }
  const monthRevenue = snapshot.orderStats?.month[0]?.revenue ?? 0
  const userCounts = snapshot.userStats?.counts[0] ?? { totalUsers: 0, activeUsers: 0, disabledUsers: 0, mrr: 0 }

  const dailyRevMap = new Map(snapshot.orderStats?.daily.map(row => [row._id, row]) ?? [])
  const dailyAuditMap = new Map(snapshot.auditStats?.daily.map(row => [row._id, row.count]) ?? [])
  const daily = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(sevenDaysStart.getTime() + i * 86_400_000)
    const date = day.toISOString().slice(0, 10)
    const rev = dailyRevMap.get(date)
    return {
      date,
      label: i === 6 ? 'Today' : DAY_LABELS[day.getUTCDay()],
      revenue: rev?.revenue ?? 0,
      orders: rev?.orders ?? 0,
      audits: dailyAuditMap.get(date) ?? 0,
    }
  })

  const usersByPlan = new Map(snapshot.userStats?.byPlan.map(row => [row._id, row.count]) ?? [])
  const revByPlan = new Map(snapshot.orderStats?.byPlan.map(row => [row._id, row.revenue]) ?? [])
  const plans = offers.map(item => ({
    id: item.id,
    name: item.name,
    amount: item.amount,
    visible: item.visible,
    users: usersByPlan.get(item.name) ?? 0,
    revenue: revByPlan.get(item.name) ?? 0,
  }))

  const statusMap = new Map(snapshot.auditStats?.byStatus.map(row => [row._id, row]) ?? [])
  const completed = statusMap.get('completed')
  const failed = statusMap.get('failed')?.count ?? 0
  const queued = (statusMap.get('queued')?.count ?? 0) + (statusMap.get('running')?.count ?? 0)
  const completedAudits = completed?.count ?? 0

  return {
    earnings: {
      totalRevenue: orderTotals.revenue,
      monthRevenue,
      mrr: userCounts.mrr,
      paidOrders: orderTotals.orders,
      refundedOrders: snapshot.refundedOrders,
    },
    daily,
    plans,
    accounts: {
      totalUsers: userCounts.totalUsers,
      activeUsers: userCounts.activeUsers,
      disabledUsers: userCounts.disabledUsers,
      recent: snapshot.recentUsers.map(member => ({
        id: String(member._id),
        email: member.email,
        name: member.name ?? null,
        plan: member.plan,
        disabled: Boolean(member.disabledAt),
      })),
    },
    platform: {
      totalWebsites: snapshot.totalWebsites,
      activeWebsites: snapshot.activeWebsites,
      totalAudits: completedAudits + failed + queued,
      completedAudits,
      failedAudits: failed,
      avgScore: completed?.avgScore != null ? Math.round(completed.avgScore) : null,
    },
    recentOrders: snapshot.recentOrders.map(row => ({
      id: row._id,
      email: row.ownerId?.email ?? 'Unknown user',
      plan: row.offer.name,
      amount: row.offer.amount,
      status: row.status,
      paidAt: (row.paidAt ?? row.updatedAt ?? row.createdAt).toISOString(),
    })),
  }
}
