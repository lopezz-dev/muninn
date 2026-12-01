import { Button, icons, notify, Popover, PopoverContent, PopoverTrigger } from '@muninn/ui'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueueState } from '../lib/queue-state'
import { useOnline } from '../lib/use-online'
import { PendingChanges } from './PendingChanges'

/**
 * Aviso de «sin conexión» y de lo que espera para enviarse (ADR-0034), en píldora con el estilo nuevo (ADR-0087).
 * Al tocarlo, la lista de cambios por enviar. Se carga en diferido: solo hace falta sin red o con algo en cola.
 */
export function OfflineNotice() {
  const online = useOnline()
  const { pending, status, retry } = useQueueState()
  const was = useRef(online)
  const { t } = useTranslation()
  const count = pending.length
  useEffect(() => {
    // Con cambios en cola, el aviso de «enviados» ya dice que volvió la conexión.
    if (online && !was.current && count === 0) notify.info(t('shell.backOnline'), { icon: 'sync' })
    was.current = online
  }, [online, count, t])

  if (online && count === 0) return null
  const label = !online
    ? count
      ? t('offline.pill', { count })
      : t('shell.offline')
    : status === 'sending'
      ? t('offline.sending', { count })
      : status === 'auth'
        ? t('offline.auth', { count })
        : t('offline.waiting', { count })
  const Icon = online ? icons.sync : icons.warning

  const pill = (
    <span className="flex items-center gap-2">
      <Icon
        size={15}
        className={online && status === 'sending' ? 'animate-spin text-accent' : 'text-accent'}
        aria-hidden="true"
      />
      {label}
    </span>
  )
  const position = 'fixed right-5 bottom-[calc(env(safe-area-inset-bottom)+132px)] z-40 md:bottom-5'
  const look =
    'glass-raised rounded-full border border-border-strong bg-surface-raised px-4 py-2 text-sm text-fg-muted shadow-popover'

  if (count === 0) {
    return (
      <div role="status" className={`pointer-events-none ${position} ${look}`}>
        {pill}
      </div>
    )
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-live="polite"
          className={`${position} ${look} cursor-pointer hover:text-fg`}
        >
          {pill}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-[min(22rem,calc(100vw-2.5rem))] p-3">
        <div className="mb-2 flex items-start justify-between gap-3 px-1">
          <div>
            <p className="font-medium text-fg text-sm">{t('offline.listTitle')}</p>
            <p className="text-xs text-fg-muted">{t('offline.listHint')}</p>
          </div>
          {online ? (
            <Button size="sm" variant="secondary" onClick={retry}>
              {t('offline.retry')}
            </Button>
          ) : null}
        </div>
        <div className="max-h-72 overflow-y-auto">
          <PendingChanges />
        </div>
      </PopoverContent>
    </Popover>
  )
}
