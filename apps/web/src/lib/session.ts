import { notify } from '@muninn/ui'
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { t } from '../i18n'
import { connectAppearance } from './appearance'
import { leaveDemo, resetAuth, signOut } from './auth'
import { currentMuninn, resetMuninn } from './muninn'
import { queryClient } from './query-client'
import { getQueueState } from './queue-state'

/** Olvida todo lo del usuario anterior (instancia del core, caché de react-query y su apariencia). */
export function forgetUserData() {
  resetMuninn()
  queryClient.clear()
  connectAppearance(null)
  // Lo guardado para leer sin conexión es privado: se borra del dispositivo (ADR-0029).
  void import('./offline').then((o) => o.clearOfflineCache())
  // Y la cola de lo escrito sin conexión (ADR-0034): quien cierra sesión con cambios pendientes ya lo aceptó.
  void import('./offline-queue').then((q) => q.clearOfflineQueue())
  // Y el historial del asistente, que también vive en este dispositivo (ADR-0041).
  void import('./assistant-history').then((h) => h.clearHistory())
}

/**
 * Cierra la sesión (o sale de la demo) con feedback. No lleva «Deshacer»: no cambia ni borra datos y
 * volver a entrar es iniciar sesión. Devuelve si se pudo; quien llama navega a /login.
 * `everywhere` la cierra también en los demás dispositivos (Ajustes › Cuenta, ADR-0061).
 */
export async function endSession(kind: 'user' | 'demo', everywhere = false): Promise<boolean> {
  try {
    if (kind === 'user') {
      // Con la sesión aún abierta (RLS): este dispositivo deja de recibir los avisos de la cuenta (ADR-0040).
      const m = await currentMuninn()?.catch(() => undefined)
      await import('./push').then((p) => p.leaveThisDevice(m)).catch(() => undefined)
      if (everywhere) {
        if (!m) throw new Error(t('session.noAccount'))
        await m.account.sessions.signOut('global')
        resetAuth()
      } else await signOut()
    } else leaveDemo()
  } catch (err) {
    notify.error(t('session.signOutFailed'), {
      description: err instanceof Error ? err.message : undefined,
    })
    return false
  }
  forgetUserData()
  notify.success(
    kind === 'demo'
      ? t('session.leftDemo')
      : everywhere
        ? t('session.signedOutEverywhere')
        : t('session.signedOut'),
    {
      icon: 'user',
      description:
        kind === 'demo' ? undefined : everywhere ? t('session.othersHint') : t('session.dataSaved'),
    },
  )
  return true
}

/**
 * Cierra la sesión (o sale de la demo) y lleva a /login. Con cambios escritos sin conexión aún sin enviar no lo hace en
 * silencio: avisa con «Cerrar sesión igualmente» (sin diálogo, ADR-0019 y ADR-0034).
 */
export function useEndSession() {
  const navigate = useNavigate()
  const end = useCallback(
    async (kind: 'user' | 'demo', everywhere = false, force = false): Promise<void> => {
      const pending = getQueueState().pending.length
      if (pending > 0 && !force) {
        notify.error(t('session.pendingChanges', { count: pending }), {
          description: t('session.pendingChangesHint'),
          action: {
            label: t('session.signOutAnyway'),
            onClick: () => void end(kind, everywhere, true),
          },
        })
        return
      }
      if (await endSession(kind, everywhere)) await navigate({ to: '/login', replace: true })
    },
    [navigate],
  )
  return end
}
