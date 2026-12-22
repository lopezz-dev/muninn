import type { ModuleName } from '@muninn/core'
import { Button, cn, Icon, IconButton, Kbd } from '@muninn/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { type ComponentType, lazy, type ReactNode, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState, Ghost, Page, useDocumentTitle } from '../components/Page'
import { currentLocale, i18n } from '../i18n'
import { accountsQuery, upcomingChargesQuery } from '../lib/finance-queries'
import { MODULE_ORDER } from '../lib/modules'
import { useAuth, useMuninn } from '../lib/muninn'
import { overviewQuery, settingsQuery } from '../lib/queries'
import { useIsDesktop, useMediaQuery } from '../lib/use-media'
import { useShell } from '../shell/shell-context'
import {
  type BlockId,
  firstModule,
  type HomeSize,
  homeLayout,
  type PlacedBlock,
} from './inicio/layout'
import { InProgress, MyTasks, Projects, Start, Upcoming, Week } from './inicio/Tasks'

/*
 * Inicio (lienzo «Muninn — Inicio por módulos»; ADR-0092): cada módulo activo aporta sus bloques y la pantalla cabe
 * entera, sin scroll. Los bloques que no son de `tasks` se cargan en diferido, con sus textos.
 */

type BlockProps = { block: PlacedBlock; size: HomeSize }

const deferred = <P,>(ns: string, load: () => Promise<ComponentType<P>>) =>
  lazy(() =>
    Promise.all([load(), i18n.loadNamespaces(ns)]).then(([component]) => ({ default: component })),
  )

const finance = () => import('./inicio/Finance')
const DEFERRED: Partial<Record<BlockId, ComponentType<BlockProps>>> = {
  charges: deferred<BlockProps>('finance', () => finance().then((x) => x.Charges)),
  month: deferred<BlockProps>('finance', () => finance().then((x) => x.Month)),
  transactions: deferred<BlockProps>('finance', () => finance().then((x) => x.LastTransactions)),
  notes: deferred<BlockProps>('notes', () => import('./inicio/Notes').then((x) => x.Notes)),
  news: deferred<BlockProps>('news', () => import('./inicio/News').then((x) => x.News)),
}
const TASKS = {
  tasks: MyTasks,
  start: Start,
  inProgress: InProgress,
  upcoming: Upcoming,
  projects: Projects,
  week: Week,
}
const NewTransaction = deferred<{ open: boolean; onOpenChange: (open: boolean) => void }>(
  'finance',
  () => import('./inicio/NewTransaction').then((x) => x.NewTransaction),
)

const ALL: ReadonlySet<ModuleName> = new Set(MODULE_ORDER)

/** El saludo según la hora: de madrugada y por la noche, el mismo. */
const daypart = (h: number) =>
  h < 6 ? 'night' : h < 14 ? 'morning' : h < 21 ? 'afternoon' : ('night' as const)

/** «lunes, 3 de noviembre» en el idioma activo (ADR-0077). */
const longDate = (d: Date) =>
  new Intl.DateTimeFormat(currentLocale() === 'es' ? 'es-ES' : 'en', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(d)

/** «Alex» de «Alex López»; nada si el nombre es el correo o el de reserva (`lib/auth.ts`). */
const firstName = (name: string) => (name.includes('@') || name === 'Tú' ? '' : name.split(' ')[0])

export function Inicio() {
  const { t } = useTranslation(['home', 'common'])
  const m = useMuninn()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const shell = useShell()
  const auth = useAuth()
  const wide = useMediaQuery('(min-width: 1024px)')
  const notPhone = useIsDesktop()
  const size: HomeSize = wide ? 'desktop' : notPhone ? 'tablet' : 'phone'

  // Mientras no se sepa qué módulos hay, el esqueleto: enseñarlo todo sería un parpadeo de contenido ajeno.
  const settings = useQuery(settingsQuery(m))
  const modules: ReadonlySet<ModuleName> | null = settings.data
    ? new Set(settings.data.enabledModules)
    : settings.isError
      ? ALL
      : null
  // Un módulo apagado tampoco pide sus datos.
  const tasksOn = modules?.has('tasks') ?? false
  const financeOn = modules?.has('finance') ?? false
  const { data } = useQuery({ ...overviewQuery(m), enabled: tasksOn })
  const charges = useQuery(upcomingChargesQuery(m, financeOn))
  const [txDialog, setTxDialog] = useState({ open: false, loaded: false })

  const now = new Date()
  const name = auth.kind === 'user' ? firstName(auth.account.name) : ''
  const part = daypart(now.getHours())
  const title = name ? t(`greetingNamed.${part}`, { name }) : t(`greeting.${part}`)
  useDocumentTitle(title)

  const ready = modules && (!tasksOn || data) && (!financeOn || !charges.isPending)
  const first = modules ? firstModule(modules) : null
  const noProjects = data?.projects.length === 0
  const layout = ready
    ? homeLayout(
        {
          modules,
          tasks: noProjects
            ? 'noProjects'
            : data?.projects.every((p) => p.open + p.done === 0)
              ? 'noTasks'
              : 'ready',
          charges: Boolean(charges.data?.length),
        },
        size,
      )
    : null

  const newTransaction = async () => {
    // Sin cuentas no hay dónde apuntarlo: Finanzas explica cómo empezar.
    const accounts = await qc.ensureQueryData(accountsQuery(m)).catch(() => [])
    if (accounts.some((a) => !a.archivedAt)) setTxDialog({ open: true, loaded: true })
    else void navigate({ to: '/finance' })
  }
  const newNote = async () => {
    const { createNote } = await import('../lib/note-actions')
    const note = await createNote(m, qc, {}, { onUndo: () => navigate({ to: '/', replace: true }) })
    if (note) void navigate({ to: '/notes/$noteId', params: { noteId: note.id } })
  }

  // Lo que se crea y la frase del saludo salen del primer módulo activo.
  let create: { label: string; run: () => void; key?: string } | null = null
  let summary = ''
  if (first === 'tasks' && data) {
    create = noProjects
      ? { label: t('shell.newProject', { ns: 'common' }), run: shell.openNewProject }
      : { label: t('newTask'), run: () => shell.openNewTask(), key: 'N' }
    if (!noProjects)
      summary = [
        data.dueToday.length ? t('summary.dueToday', { count: data.dueToday.length }) : null,
        data.overdue.length ? t('summary.overdue', { count: data.overdue.length }) : null,
        data.overdue.length || data.dueToday.length ? null : t('summary.nothingDue'),
        // En el teléfono la línea no da para más, y «En curso» ya tiene su bloque.
        size !== 'phone' && data.inProgress.length
          ? t('summary.inProgress', { count: data.inProgress.length })
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
  } else if (first === 'finance') {
    create = { label: t('newTransaction'), run: () => void newTransaction() }
    if (charges.data)
      summary = charges.data.length
        ? t('summary.charges', { count: charges.data.length })
        : t('summary.noCharges')
  } else if (first === 'notes') {
    create = { label: t('newNote'), run: () => void newNote() }
  }

  const render = (block: PlacedBlock): ReactNode => {
    const Deferred = DEFERRED[block.id]
    if (Deferred)
      return (
        <Suspense fallback={<Ghost className="h-full min-h-32 opacity-40" />}>
          <Deferred block={block} size={size} />
        </Suspense>
      )
    const Tasks = TASKS[block.id as keyof typeof TASKS]
    return data ? <Tasks data={data} block={block} size={size} /> : null
  }

  return (
    // lg: el panel mide la ventana (ADR-0050); si es muy baja, hace scroll `<main>` y no se corta nada. En el teléfono
    // aprovecha parte del hueco que `<main>` deja sobre la barra.
    <Page className="gap-3 max-md:-mb-6 md:gap-4 lg:min-h-0">
      <header className="flex items-start gap-3 md:items-end md:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-xs font-semibold tracking-wider text-fg-subtle uppercase">
            {longDate(now)}
          </p>
          <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
          {summary ? <p className="truncate text-base text-fg-muted">{summary}</p> : null}
        </div>
        <div className="flex shrink-0 gap-2 md:hidden">
          <IconButton
            variant="secondary"
            size="lg"
            aria-label={t('shell.searchOrAsk', { ns: 'common' })}
            icon={<Icon name="search" size={20} />}
            onClick={() => shell.openPalette()}
          />
          {create ? (
            <IconButton
              variant="primary"
              size="lg"
              aria-label={create.label}
              icon={<Icon name="plus" size={20} />}
              onClick={create.run}
            />
          ) : null}
        </div>
        <div className="hidden shrink-0 flex-wrap gap-2 md:flex">
          <Button asChild>
            <Link to="/assistant">
              <Icon name="assistant" className="text-accent" />
              {t('askMuninn')}
            </Link>
          </Button>
          {create ? (
            <Button variant="primary" onClick={create.run}>
              <Icon name="plus" />
              {create.label}
              {create.key ? (
                <Kbd className="border-accent-fg/30 text-accent-fg">{create.key}</Kbd>
              ) : null}
            </Button>
          ) : null}
        </div>
      </header>

      {!ready ? (
        <div aria-hidden="true" className="flex flex-col gap-3">
          <Ghost className="h-14 opacity-40" />
          <Ghost className="h-56 opacity-40" />
        </div>
      ) : layout ? (
        <section
          aria-label={t('summary.label')}
          className={cn('grid gap-2.5 md:gap-3', size === 'desktop' && 'min-h-0 flex-1')}
          style={{
            gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
            gridTemplateRows:
              size !== 'desktop'
                ? undefined
                : layout.shortFirstRow
                  ? 'auto minmax(240px, 1fr)'
                  : `repeat(${layout.rows}, minmax(${layout.rows === 1 ? 320 : 164}px, 1fr))`,
          }}
        >
          {layout.blocks.map((block) => (
            <div
              key={block.id}
              className="min-h-0 min-w-0"
              style={{ gridColumn: `span ${block.cols}`, gridRow: `span ${block.tall}` }}
            >
              {render(block)}
            </div>
          ))}
        </section>
      ) : (
        <EmptyState
          icon="home"
          title={t('empty.modulesTitle')}
          actions={
            <Button asChild variant="primary">
              <Link to="/settings/$seccion" params={{ seccion: 'modules' }}>
                {t('empty.modulesAction')}
              </Link>
            </Button>
          }
        >
          {t('empty.modules')}
        </EmptyState>
      )}

      {txDialog.loaded ? (
        <Suspense fallback={null}>
          <NewTransaction
            open={txDialog.open}
            onOpenChange={(open: boolean) => setTxDialog((d) => ({ ...d, open }))}
          />
        </Suspense>
      ) : null}
    </Page>
  )
}
