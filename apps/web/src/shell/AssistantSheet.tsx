import { Dialog, SheetContent } from '@muninn/ui'
import { useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AssistantChat } from '../screens/asistente/AssistantChat'

/**
 * El Asistente como hoja en el teléfono (ADR-0090, lienzo «Muninn — Móvil 2.0»): se abre sobre la pantalla en la que
 * estás y se cierra arrastrando el asa o con la X. Se carga en diferido, como el resto de diálogos del shell.
 */
export function AssistantSheet({
  open,
  question,
  onOpenChange,
  onQuestionSent,
}: {
  open: boolean
  question?: string
  onOpenChange: (open: boolean) => void
  onQuestionSent: () => void
}) {
  const { t } = useTranslation('common')
  const [title, setTitle] = useState<string | null>(null)

  // Tocar un enlace de una respuesta (una tarea, una nota) te lleva allí: la hoja se aparta para que la veas.
  const path = useRouterState({ select: (s) => s.location.pathname })
  const openedAt = useRef(path)
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al abrir; el cambio de ruta lo mira el de abajo
  useEffect(() => {
    if (open) openedAt.current = path
  }, [open])
  useEffect(() => {
    if (open && path !== openedAt.current) onOpenChange(false)
  }, [path, open, onOpenChange])

  const onTitle = useCallback((next: string | null) => setTitle(next), [])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" title={title ?? t('nav.assistant')} className="h-[92dvh]">
        <div className="flex min-h-full flex-col">
          <AssistantChat
            variant="sheet"
            question={question}
            onQuestionSent={onQuestionSent}
            onTitle={onTitle}
          />
        </div>
      </SheetContent>
    </Dialog>
  )
}
