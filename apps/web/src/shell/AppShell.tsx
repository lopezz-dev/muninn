import type { Project } from '@muninn/core'
import { cn } from '@muninn/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Outlet, useRouter, useRouterState } from '@tanstack/react-router'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { accountSheet, isPhone, settingsViewOf, useAccountSheet } from '../lib/account-sheet'
import { restoreDeviceName } from '../lib/device-name'
import { typingIn } from '../lib/keyboard'
import { registerLinkMenuHost, useLinkAsk } from '../lib/link-menu'
import { useEnabledModules } from '../lib/modules'
import { useMuninn } from '../lib/muninn'
import { keys, settingsQuery } from '../lib/queries'
import { SECTIONS, type SectionId, sectionEnabled, sectionOf } from './nav'
import { Sidebar } from './Sidebar'
import { type NewTaskPreset, type ShellApi, ShellContext } from './shell-context'
import { TabBar } from './TabBar'

// Diferidos: los diálogos, la pantalla de «módulo desactivado» y el aviso de «sin conexión» no viajan con el shell.
// El buscador se pide nada más pintar el shell (fuera del JS del arranque) y casi siempre está listo al abrirlo.
const CommandPalette = lazy(() =>
  import('./CommandPalette').then((m) => ({ default: m.CommandPalette })),
)
const ModuleOff = lazy(() => import('./ModuleOff').then((m) => ({ default: m.ModuleOff })))
const OfflineNotice = lazy(() =>
  import('./OfflineNotice').then((m) => ({ default: m.OfflineNotice })),
)
// Solo se descarga si el informe de la mañana está activado (ADR-0043): lleva @muninn/assistant.
const MorningReportRunner = lazy(() =>
  import('./MorningReportRunner').then((m) => ({ default: m.MorningReportRunner })),
)
const NewTaskDialog = lazy(() =>
  import('./NewTaskDialog').then((m) => ({ default: m.NewTaskDialog })),
)
const ProjectDialog = lazy(() =>
  import('./ProjectDialog').then((m) => ({ default: m.ProjectDialog })),
)
// La hoja «Tu cuenta» del teléfono lleva el contenido de Ajustes: solo se descarga al abrirla.
const AccountSheet = lazy(() => import('./AccountSheet').then((m) => ({ default: m.AccountSheet })))
// El menú «Abrir · Copiar» de los enlaces externos (táctil, ADR-0073): se pide al primer toque en uno.
const AssistantSheet = lazy(() =>
  import('./AssistantSheet').then((m) => ({ default: m.AssistantSheet })),
)
const LinkMenu = lazy(() => import('./LinkMenu').then((m) => ({ default: m.LinkMenu })))

/**
 * En el teléfono, un enlace a `/settings/<sección>` no cambia de pantalla: abre la hoja «Tu cuenta» en esa sección,
 * encima de la que estás (ADR-0072). Se intercepta el clic antes que el `<Link>` (que respeta `defaultPrevented`);
 * lo que navega por código o entra de cero lo resuelve el `beforeLoad` de `/settings` en el router.
 */
function useSettingsLinksInSheet() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return
      const a = (e.target as Element | null)?.closest?.('a[href]')
      if (!(a instanceof HTMLAnchorElement) || a.origin !== location.origin || a.target) return
      const view = settingsViewOf(a.pathname)
      if (!view || !isPhone()) return
      e.preventDefault()
      accountSheet.open(view)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
}

/**
 * Estructura común de todas las pantallas (ADR-0054): barra lateral completa en el ordenador (≥ 1024 px), raíl de
 * iconos en tablet (768–1023 px) y barra de pestañas en el teléfono (< 768 px); buscador ⌘K y diálogos globales.
 * Las pantallas se cargan en diferido dentro de `<Outlet />`.
 */
export function AppShell() {
  const [palette, setPalette] = useState<{ open: boolean; query: string }>({
    open: false,
    query: '',
  })
  const [projectDialog, setProjectDialog] = useState<{
    open: boolean
    loaded: boolean
    /** El que se edita; sin él, se crea uno nuevo. */
    project?: Project
  }>({ open: false, loaded: false })
  const [newTask, setNewTask] = useState<{ open: boolean; preset: NewTaskPreset; loaded: boolean }>(
    {
      open: false,
      preset: {},
      loaded: false,
    },
  )
  const mainRef = useRef<HTMLElement>(null)
  const sheet = useAccountSheet()
  const sheetLoaded = useRef(false)
  if (sheet.open) sheetLoaded.current = true
  useSettingsLinksInSheet()
  const linkAsk = useLinkAsk()
  useEffect(registerLinkMenuHost, [])
  const { t } = useTranslation()
  const m = useMuninn()
  const qc = useQueryClient()
  // El nombre que le pusiste a este dispositivo vuelve a la sesión nueva al entrar (ADR-0082).
  useEffect(() => {
    void restoreDeviceName(m, () => qc.invalidateQueries({ queryKey: keys.accountSessions }))
  }, [m, qc])
  const modules = useEnabledModules()
  const settings = useQuery(settingsQuery(m)).data
  const reportOn =
    (settings?.preferences.morningReport as { enabled?: unknown } | undefined)?.enabled === true
  const tasksOn = sectionEnabled('projects', modules)
  const router = useRouter()
  // Las pantallas de las secciones activas, descargadas con el navegador ocioso (ADR-0084): la primera visita no espera.
  const warmKey = modules ? [...modules].sort().join() : null
  // biome-ignore lint/correctness/useExhaustiveDependencies: `warmKey` resume `modules`; se repite solo si cambian.
  useEffect(() => {
    if (warmKey === null) return
    const ids = (Object.keys(SECTIONS) as SectionId[]).filter((id) => sectionEnabled(id, modules))
    // El precalentado va en su propio chunk: no suma al arranque.
    let live = true
    let cancel = () => {}
    void import('../lib/warm-up').then((w) => {
      if (live)
        cancel = w.warmUp(
          router,
          ids.map((id) => SECTIONS[id].to),
        )
    })
    return () => {
      live = false
      cancel()
    }
  }, [router, warmKey])

  const openPalette = useCallback((query = '') => setPalette({ open: true, query }), [])
  const openNewProject = useCallback(() => setProjectDialog({ open: true, loaded: true }), [])
  const openEditProject = useCallback(
    (project: Project) => setProjectDialog({ open: true, loaded: true, project }),
    [],
  )
  const openNewTask = useCallback(
    (preset: NewTaskPreset = {}) => setNewTask({ open: true, preset, loaded: true }),
    [],
  )
  // El Asistente: en el teléfono, hoja sobre la pantalla en la que estás (ADR-0090); en el ordenador, su pantalla.
  const [assistant, setAssistant] = useState<{ open: boolean; question?: string; loaded: boolean }>(
    { open: false, loaded: false },
  )
  const openAssistant = useCallback(
    (question?: string) => {
      if (matchMedia('(min-width: 768px)').matches) {
        void router.navigate({ to: '/assistant', search: question ? { q: question } : {} })
      } else setAssistant({ open: true, question, loaded: true })
    },
    [router],
  )
  const onAssistantQuestionSent = useCallback(
    () => setAssistant((a) => ({ ...a, question: undefined })),
    [],
  )
  const api = useMemo<ShellApi>(
    () => ({ openPalette, openNewProject, openEditProject, openNewTask, openAssistant }),
    [openPalette, openNewProject, openEditProject, openNewTask, openAssistant],
  )

  // ⌘K / Ctrl+K abre y cierra el buscador desde cualquier sitio, también dentro de un campo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette((p) => ({ open: !p.open, query: '' }))
      } else if (
        e.key.toLowerCase() === 'n' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !typingIn(e.target) &&
        tasksOn
      ) {
        // N: tarea nueva, como en el diseño.
        e.preventDefault()
        openNewTask()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openNewTask, tasksOn])

  // Al cambiar de sección, el foco va al contenido: quien navega con teclado o lector de
  // pantalla empieza por la pantalla nueva y no por el principio de la barra lateral.
  const section = useRouterState({ select: (s) => sectionOf(s.location.pathname) })
  const prevSection = useRef(section)
  useEffect(() => {
    if (prevSection.current === section) return
    prevSection.current = section
    mainRef.current?.focus({ preventScroll: true })
  }, [section])

  // Al llegar a otra pantalla (desde «Ir a», una pestaña o un enlace de dentro), la hoja «Tu cuenta» se cierra. Se mira
  // la ruta ya resuelta: un enlace directo a `/settings/…` en el teléfono vuelve a la misma y no la cierra.
  const resolved = useRouterState({ select: (s) => s.resolvedLocation?.pathname })
  const prevResolved = useRef(resolved)
  useEffect(() => {
    if (prevResolved.current === resolved) return
    const first = prevResolved.current === undefined
    prevResolved.current = resolved
    // La primera vez no: si se entró por un enlace directo, la hoja ya viene abierta.
    if (!first) accountSheet.close()
  }, [resolved])

  // Una sección cuyo módulo está desactivado no se pinta: en su lugar, cómo activarlo.
  const off = section && !sectionEnabled(section, modules) ? section : null

  // El detalle de una tarea y una nota abierta ocupan toda la pantalla en móvil y traen sus propias barras.
  const immersive = useRouterState({
    select: (s) => /^\/(?:projects\/[^/]+\/tasks|notes)\/./.test(s.location.pathname),
  })

  return (
    <ShellContext.Provider value={api}>
      <a
        href="#contenido"
        className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-fg focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {t('shell.skipToContent')}
      </a>
      {/*
       * Escritorio: la ventana no hace scroll; lo hace <main> (ADR-0050). Así una pantalla puede medir justo el
       * alto de la ventana (`Page fit`) y llevar el scroll dentro de su lista. En el móvil sigue el scroll de la
       * página, que es el que conocen Safari y la barra de pestañas.
       */}
      <div className="flex min-h-[max(100dvh,var(--screen-h,0px))] md:h-dvh md:min-h-dvh">
        <Sidebar className="hidden md:flex" />
        <main
          id="contenido"
          ref={mainRef}
          tabIndex={-1}
          data-scroll-restoration-id="contenido"
          className={cn(
            // overflow-x-clip: red de seguridad para que nada empuje la pantalla hacia los lados en el teléfono. No
            // crea contenedor de scroll, así que los `sticky` siguen pegándose a la ventana.
            'flex min-w-0 flex-1 flex-col px-5 max-md:overflow-x-clip pt-[max(24px,calc(env(safe-area-inset-top)+10px))] outline-none md:overflow-y-auto md:px-7 md:pt-7 md:pb-8 lg:px-10',
            immersive
              ? 'pb-[calc(env(safe-area-inset-bottom)+104px)]'
              : 'pb-[calc(env(safe-area-inset-bottom)+112px)]',
          )}
        >
          {off ? (
            <Suspense fallback={null}>
              <ModuleOff section={off} />
            </Suspense>
          ) : (
            <Outlet />
          )}
        </main>
        {immersive ? null : <TabBar className="md:hidden" />}
      </div>
      <Suspense fallback={null}>
        <CommandPalette
          open={palette.open}
          initialQuery={palette.query}
          onOpenChange={(open) => setPalette((p) => ({ ...p, open }))}
        />
        <OfflineNotice />
      </Suspense>
      {reportOn ? (
        <Suspense fallback={null}>
          <MorningReportRunner />
        </Suspense>
      ) : null}
      {linkAsk ? (
        <Suspense fallback={null}>
          <LinkMenu key={linkAsk.url + linkAsk.rect.top} ask={linkAsk} />
        </Suspense>
      ) : null}
      {sheetLoaded.current ? (
        <Suspense fallback={null}>
          <AccountSheet />
        </Suspense>
      ) : null}
      {projectDialog.loaded ? (
        <Suspense fallback={null}>
          <ProjectDialog
            open={projectDialog.open}
            project={projectDialog.project}
            onOpenChange={(open) => setProjectDialog((p) => ({ ...p, open }))}
          />
        </Suspense>
      ) : null}
      {assistant.loaded ? (
        <Suspense fallback={null}>
          <AssistantSheet
            open={assistant.open}
            question={assistant.question}
            onOpenChange={(open) => setAssistant((a) => ({ ...a, open }))}
            onQuestionSent={onAssistantQuestionSent}
          />
        </Suspense>
      ) : null}
      {newTask.loaded ? (
        <Suspense fallback={null}>
          <NewTaskDialog
            open={newTask.open}
            preset={newTask.preset}
            onOpenChange={(open) => setNewTask((t) => ({ ...t, open }))}
            onNewProject={openNewProject}
          />
        </Suspense>
      ) : null}
    </ShellContext.Provider>
  )
}
