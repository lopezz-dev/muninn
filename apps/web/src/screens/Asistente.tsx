import { getRouteApi } from '@tanstack/react-router'
import { useCallback } from 'react'
import { Page } from '../components/Page'
import { AssistantChat } from './asistente/AssistantChat'

const route = getRouteApi('/_app/assistant')

/**
 * Pantalla del Asistente (Asistente.dc.html, ADR-0041). En el teléfono, el Asistente se abre además como hoja sobre
 * cualquier pantalla (ADR-0090); esta ruta sigue sirviendo para los enlaces directos.
 */
export function Asistente() {
  const { q } = route.useSearch()
  const navigate = route.useNavigate()
  // La pregunta del buscador sale de la URL una vez enviada.
  const onQuestionSent = useCallback(() => void navigate({ search: {}, replace: true }), [navigate])
  return (
    <Page>
      <AssistantChat question={q} onQuestionSent={onQuestionSent} />
    </Page>
  )
}
