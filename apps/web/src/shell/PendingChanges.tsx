import { icons, notify } from '@muninn/ui'
import { useTranslation } from 'react-i18next'
import { timeAgo } from '../lib/dates'
import { useQueueState } from '../lib/queue-state'

/**
 * Los cambios escritos sin conexión que aún no se han enviado (ADR-0034), en el orden en que se enviarán, con
 * «Descartar» en cada uno. Lo usan el aviso del shell y Ajustes › Datos.
 */
export function PendingChanges() {
  const { t } = useTranslation()
  const { pending, discard } = useQueueState()
  if (pending.length === 0)
    return <p className="px-1 py-2 text-sm text-fg-muted">{t('offline.empty')}</p>
  return (
    <ol className="flex flex-col gap-1">
      {pending.map((p) => (
        <li key={p.id} className="flex items-center gap-3 rounded-md bg-surface px-3 py-2">
          <icons.clock size={15} className="shrink-0 text-fg-subtle" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-fg">
              {t(`offline.op.${p.op}`, { title: p.title })}
            </p>
            <p className="text-xs text-fg-muted">{timeAgo(p.createdAt)}</p>
          </div>
          <button
            type="button"
            className="shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-xs text-fg-muted hover:bg-surface-hover hover:text-fg"
            onClick={() => {
              discard(p.id)
              notify.info(t('offline.removed'), { icon: 'trash' })
            }}
          >
            {t('offline.discard')}
          </button>
        </li>
      ))}
    </ol>
  )
}
