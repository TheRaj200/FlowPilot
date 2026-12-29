import { useQuery } from '@tanstack/react-query'
import { offer, type Offer } from '@flowpilot/shared/billing'

export function useCatalog() {
  return useQuery({
    queryKey: ['plans'],
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/v1/plans', { signal })
      if (!response.ok) throw new Error('Cannot load plans')
      return offer.array().min(1).parse((await response.json()).data)
    },
    staleTime: 10000, refetchInterval: 30000, retry: 1,
  })
}

export function matchPlan(rows: Offer[] | undefined, id: string | null) {
  return rows?.find(row => row.id.toLowerCase() === id?.toLowerCase())
}

export function planDestination(item: Offer, current?: string) {
  if (!current) return '/signup?plan=' + item.id
  if (current === item.name) return '/dashboard'
  return '/billing?select=' + item.id
}
