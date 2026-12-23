import { cn, Icon } from '@muninn/ui'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { timeAgo } from '../../lib/dates'
import { useMuninn } from '../../lib/muninn'
import { byPinnedThenRecent, noteTitle } from '../../lib/notes'
import { notesQuery } from '../../lib/notes-queries'
import { ListBlock, smallRow } from './Block'
import type { PlacedBlock } from './layout'

/** Las fijadas y las últimas que has tocado. Las carpetas no: no hay nada que leer en ellas. */
export function Notes({ block }: { block: PlacedBlock }) {
  const { t } = useTranslation('home')
  const m = useMuninn()
  const notes = useQuery(notesQuery(m)).data
  const list = (notes ?? []).filter((n) => n.kind !== 'folder').sort(byPinnedThenRecent)
  return (
    <ListBlock
      title={t('notes.title')}
      target={{ to: '/notes' }}
      actionLabel={t('block.all')}
      rows={block.rows}
      items={list.map((n) => (
        <li key={n.id} className={cn(smallRow, block.lead && 'h-12 lg:h-11 lg:text-base')}>
          <Icon
            name={n.pinned ? 'pin' : 'notes'}
            size={15}
            className={cn('shrink-0', n.pinned ? 'text-accent' : 'text-fg-subtle')}
          />
          <Link
            to="/notes/$noteId"
            params={{ noteId: n.id }}
            className="min-w-0 flex-1 truncate hover:underline"
          >
            {noteTitle(n)}
          </Link>
          {block.lead ? (
            <span className="shrink-0 text-xs text-fg-subtle">{timeAgo(n.updatedAt)}</span>
          ) : null}
        </li>
      ))}
      empty={notes ? t('notes.empty') : null}
    />
  )
}
