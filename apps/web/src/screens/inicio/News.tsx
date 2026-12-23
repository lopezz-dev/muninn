import { cn } from '@muninn/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { timeAgo } from '../../lib/dates'
import { externalLink } from '../../lib/external-link'
import { useMuninn } from '../../lib/muninn'
import { itemDate, markRead, newsItemsQuery } from '../../lib/news'
import { ListBlock, smallRow } from './Block'
import type { PlacedBlock } from './layout'

/** Los titulares más recientes. No dice cuántos hay: son cientos, y «Todas» ya lleva a ellos. */
export function News({ block }: { block: PlacedBlock }) {
  const { t } = useTranslation('home')
  const m = useMuninn()
  const qc = useQueryClient()
  const items = useQuery(newsItemsQuery(m)).data
  const list = [...(items ?? [])]
    .sort((a, b) => itemDate(b).localeCompare(itemDate(a)))
    .slice(0, block.rows ?? 20)
  return (
    <ListBlock
      title={t('news.title')}
      target={{ to: '/news' }}
      actionLabel={t('block.all')}
      seeAllLabel={t('block.all')}
      rows={block.rows}
      items={list.map((i) => (
        <li key={i.id} className={cn(smallRow, block.lead && 'h-12 lg:h-11 lg:text-base')}>
          <a
            {...externalLink(i.url, { onOpen: () => markRead(m, qc, i) })}
            className={cn('min-w-0 flex-1 truncate hover:underline', i.readAt && 'text-fg-muted')}
          >
            {i.title}
          </a>
          <span className="shrink-0 text-xs text-fg-subtle">{timeAgo(itemDate(i))}</span>
        </li>
      ))}
      empty={items ? t('news.empty') : null}
    />
  )
}
