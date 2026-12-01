import { cn, icons } from '@muninn/ui'
import { useTranslation } from 'react-i18next'
import { usePending } from '../lib/queue-state'

/**
 * Marca de «sin enviar» (ADR-0034): algo cambiado sin conexión que aún no ha llegado al servidor. Sin colores ni
 * animaciones nuevos; desaparece al enviarse.
 */
export function PendingMark({ id, className }: { id: string; className?: string }) {
  const { t } = useTranslation()
  if (!usePending(id)) return null
  return (
    <span
      role="img"
      aria-label={t('offline.pendingMark')}
      title={t('offline.pendingMark')}
      className={cn('inline-flex shrink-0 text-fg-muted', className)}
    >
      <icons.clock size={13} aria-hidden="true" />
    </span>
  )
}
