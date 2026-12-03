import { useCallback, useEffect, useState } from 'react'
import {
  getDiscoveryCollections,
  replaceDiscoveryCollection,
  type CuratedCollectionEntryDto,
  type CuratedCollectionsDto,
  type DiscoveryCollectionKey,
  type PlatformRestaurantLookupDto,
} from '@/platform/api/platformAdmin'
import { userFacingApiError } from '@/lib/platformErrors'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardDescription, CardTitle } from '@/components/ui/Card'
import { MaterialIcon } from '@/components/ui/Icon'
import { useLocale } from '@/context/LocaleContext'
import { useToast } from '@/context/ToastContext'
import { usePlatformAccess } from '@/platform/auth/usePlatformAccess'
import { RestaurantPicker, entityLabel } from '@/platform/ui/EntitySearchPicker'
import { PlatformListPage } from '@/platform/ui/PlatformListPage'

/** Backend limit per curated list (ADR-066). */
const MAX_ENTRIES = 20

interface DraftEntry {
  restaurantId: string
  restaurantName: string
  visible: boolean
}

const COLLECTIONS: { key: DiscoveryCollectionKey; field: keyof CuratedCollectionsDto }[] = [
  { key: 'MustTry', field: 'mustTry' },
  { key: 'Featured', field: 'featured' },
]

function toDraft(entries: CuratedCollectionEntryDto[] | undefined): DraftEntry[] {
  return [...(entries ?? [])]
    .sort((a, b) => a.position - b.position)
    .map(({ restaurantId, restaurantName, visible }) => ({
      restaurantId,
      restaurantName,
      visible,
    }))
}

function sameOrder(a: DraftEntry[], b: DraftEntry[]): boolean {
  return a.length === b.length && a.every((entry, i) => entry.restaurantId === b[i].restaurantId)
}

/**
 * The customer app's curated Home carousels, "Must try" and "Featured on
 * Tavola" (ADR-066). Each list is edited as a whole and saved in display
 * order. PlatformSupport sees the lists read-only.
 */
export function PlatformHomeCollectionsPage() {
  const { t } = useLocale()
  const { canQuery } = usePlatformAccess()
  const p = t.platform.homeCollections

  const [saved, setSaved] = useState<CuratedCollectionsDto | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!canQuery) return
      setLoading(true)
      setError(null)
      try {
        const data = await getDiscoveryCollections(signal)
        if (!signal?.aborted) setSaved(data)
      } catch (err) {
        if (!signal?.aborted) setError(userFacingApiError(err, t, p.errorLoad))
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [canQuery, p.errorLoad, t],
  )

  useEffect(() => {
    const ac = new AbortController()
    void load(ac.signal)
    return () => ac.abort()
  }, [load])

  return (
    <PlatformListPage
      title={p.title}
      subtitle={p.subtitle}
      canQuery={canQuery}
      loading={loading && saved === null}
      hasRows={saved !== null}
      error={error}
      onRetry={() => void load()}
      emptyIcon="view_carousel"
      emptyTitle={p.title}
      emptyBody={p.subtitle}
    >
      {saved && (
        <div className="grid gap-6 xl:grid-cols-2">
          {COLLECTIONS.map(({ key, field }) => (
            <CollectionEditor
              // Remount when the stored list changes so the draft restarts from it.
              key={`${key}:${saved[field].map((entry) => entry.restaurantId).join(',')}`}
              collection={key}
              saved={toDraft(saved[field])}
              onSaved={setSaved}
            />
          ))}
        </div>
      )}
    </PlatformListPage>
  )
}

function CollectionEditor({
  collection,
  saved,
  onSaved,
}: {
  collection: DiscoveryCollectionKey
  saved: DraftEntry[]
  onSaved: (data: CuratedCollectionsDto) => void
}) {
  const { t } = useLocale()
  const { toast } = useToast()
  const { canMutate } = usePlatformAccess()
  const p = t.platform.homeCollections
  const copy = collection === 'MustTry' ? p.mustTry : p.featured

  const [draft, setDraft] = useState<DraftEntry[]>(saved)
  const [busy, setBusy] = useState(false)

  const dirty = !sameOrder(draft, saved)
  const full = draft.length >= MAX_ENTRIES
  const editable = canMutate && !busy

  const add = (row: PlatformRestaurantLookupDto | null): void => {
    if (!row) return
    if (draft.some((entry) => entry.restaurantId === row.id)) {
      toast('info', p.alreadyListed)
      return
    }
    if (full) return
    setDraft([
      ...draft,
      {
        restaurantId: row.id,
        restaurantName: entityLabel(row),
        visible: row.status === undefined || row.status === 'Active',
      },
    ])
  }

  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta
    if (target < 0 || target >= draft.length) return
    const next = [...draft]
    ;[next[index], next[target]] = [next[target], next[index]]
    setDraft(next)
  }

  const remove = (index: number): void => {
    setDraft(draft.filter((_, i) => i !== index))
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const data = await replaceDiscoveryCollection(
        collection,
        draft.map((entry) => entry.restaurantId),
      )
      onSaved(data)
      toast('success', p.saveSuccess)
    } catch (err) {
      toast('error', userFacingApiError(err, t, p.saveError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle>{copy.title}</CardTitle>
          <CardDescription>{copy.description}</CardDescription>
        </div>
        <Badge tone={draft.length > 0 ? 'brand' : 'neutral'} variant="outline">
          {p.count.replace('{count}', String(draft.length)).replace('{max}', String(MAX_ENTRIES))}
        </Badge>
      </div>

      {draft.length === 0 ? (
        <p className="rounded-lg border border-dashed border-outline-variant px-4 py-6 text-center text-body-sm text-on-surface-variant">
          {p.empty}
        </p>
      ) : (
        <ol className="space-y-2">
          {draft.map((entry, index) => (
            <li
              key={entry.restaurantId}
              className="flex items-center gap-3 rounded-lg border border-outline-variant/60 bg-surface-container-lowest px-3 py-2"
            >
              <span className="w-6 shrink-0 text-center text-label-md text-on-surface-variant tabular-nums">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-on-surface">
                {entry.restaurantName || entry.restaurantId}
              </span>
              {!entry.visible && (
                <Badge tone="warning" size="sm" title={p.hiddenHint}>
                  {p.hidden}
                </Badge>
              )}
              {canMutate && (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={!editable || index === 0}
                    aria-label={p.moveUp}
                    onClick={() => move(index, -1)}
                  >
                    <MaterialIcon name="arrow_upward" size={16} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={!editable || index === draft.length - 1}
                    aria-label={p.moveDown}
                    onClick={() => move(index, 1)}
                  >
                    <MaterialIcon name="arrow_downward" size={16} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={!editable}
                    aria-label={p.remove}
                    onClick={() => remove(index)}
                  >
                    <MaterialIcon name="close" size={16} />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {canMutate ? (
        <>
          <RestaurantPicker
            selected={null}
            onSelect={add}
            disabled={!editable || full}
            label={p.add}
            hint={full ? p.fullHint : p.addHint}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={!dirty || busy}
              onClick={() => setDraft(saved)}
            >
              {p.discard}
            </Button>
            <Button type="button" disabled={!dirty || busy} onClick={() => void save()}>
              {busy ? p.saving : p.save}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-body-sm text-on-surface-variant">{p.readOnly}</p>
      )}
    </Card>
  )
}
