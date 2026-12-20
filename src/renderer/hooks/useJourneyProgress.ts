import { useQuery } from '@tanstack/react-query'
import { getEverkeepApi, unwrap } from '@renderer/lib/api'
import { useVaultStore } from '@renderer/state/vaultStore'
import { useJourneyStore } from '@renderer/state/journeyStore'
import { withSavedTopics } from '@shared/sections/journey'

export function useJourneyProgress() {
  const session = useVaultStore(s => s.session)
  const vaults = useJourneyStore(s => s.vaults)
  const query = useQuery({ queryKey: ['dashboard', session?.metadata.id], queryFn: () => unwrap(getEverkeepApi().vault.getDashboard()), enabled: Boolean(session && !session.isLocked) })
  const counts = query.data?.topicCounts ?? {}
  const statuses = withSavedTopics(vaults[session?.metadata.id ?? ''] ?? {}, counts, query.data?.hasContactProgress)
  return { statuses, counts, ready: query.isSuccess }
}
