import type { FinanceCategory, PlanGroupWithCategories, PlanTemplateKey } from '@muninn/core'
import { PLAN_TEMPLATES, planTemplate } from '@muninn/core'
import { Button, Chip, cn, Icon, IconButton, icons, projectColor, TextField } from '@muninn/ui'
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SelectMenu } from '../../components/SelectMenu'
import { SwatchPicker } from '../../components/SwatchPicker'
import { currentLocale } from '../../i18n'
import { percentText } from '../../lib/finance'
import {
  type DraftGroup,
  draftInput,
  draftTotal,
  eurosText,
  stepTarget,
  toggleCategory,
} from '../../lib/finance-plan'
import { savePlan } from '../../lib/finance-plan-actions'
import { useMuninn } from '../../lib/muninn'
import { asColor, COLORS } from './Accounts'

const STEP = 5
const MAX_GROUPS = 12
const NEVER = 'never'
/** A partir de qué día la nómina puede contar para el mes siguiente. */
const CUTOFF_DAYS = [15, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]

const newKey = () => crypto.randomUUID()

/**
 * El editor del plan (lienzo «Elegir una plantilla»; ADR-0091): una plantilla de partida, cuánto puede llevarse cada
 * grupo y qué categorías cuentan en él. Nada se guarda hasta pulsar «Guardar plan».
 */
export function PlanEditor({
  saved,
  categories,
  base,
  cutoffDay,
  onDone,
}: {
  saved: PlanGroupWithCategories[]
  categories: FinanceCategory[]
  /** La nómina, para decir los objetivos también en euros. */
  base: number | null
  cutoffDay: number | null
  onDone: () => void
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const qc = useQueryClient()
  const fromTemplate = (key: PlanTemplateKey): DraftGroup[] =>
    planTemplate(
      key,
      categories.filter((c) => !c.archivedAt),
      currentLocale() === 'es' ? 'es' : 'en',
    ).map((g) => ({ ...g, key: newKey() }))

  const [template, setTemplate] = useState<PlanTemplateKey | null>(saved.length ? null : 'goals')
  const [groups, setGroups] = useState<DraftGroup[]>(() =>
    saved.length ? saved.map((g) => ({ ...g, key: g.id })) : fromTemplate('goals'),
  )
  const [open, setOpen] = useState<string | null>(null)
  const [day, setDay] = useState(cutoffDay)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  const total = draftTotal(groups)
  const keep = 100 - total
  const euros = (pct: number) => (base ? eurosText((base * pct) / 100) : '')
  const spending = categories.filter((c) => c.kind === 'expense' && !c.archivedAt)
  const nameOf = new Map(categories.map((c) => [c.id, c.name]))
  const placed = new Set(groups.flatMap((g) => g.categoryIds))
  const loose = spending.filter((c) => !placed.has(c.id))
  const change = (key: string, patch: Partial<DraftGroup>) =>
    setGroups((gs) => gs.map((g) => (g.key === key ? { ...g, ...patch } : g)))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const unnamed = groups.find((g) => !g.name.trim())
    if (unnamed) {
      setFailed(true)
      setOpen(unnamed.key)
      return
    }
    setSaving(true)
    const ok = await savePlan(m, qc, draftInput(groups), { from: cutoffDay, to: day })
    setSaving(false)
    if (ok) onDone()
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <fieldset className="grid grid-cols-3 gap-2">
        <legend className="mb-2 text-sm font-medium text-fg-muted">{t('plan.template')}</legend>
        {PLAN_TEMPLATES.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={template === k}
            onClick={() => {
              setTemplate(k)
              setGroups(fromTemplate(k))
              setOpen(null)
            }}
            className={cn(
              'min-h-14 cursor-pointer rounded-lg border-2 bg-surface-raised px-2 py-2 text-base font-medium outline-none transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent',
              template === k ? 'border-accent' : 'border-border-strong',
            )}
          >
            {t(`plan.templates.${k}`)}
          </button>
        ))}
      </fieldset>

      <div className="flex flex-col">
        <h3 className="text-sm font-medium text-fg-muted">{t('plan.atMost')}</h3>
        <ul className="flex flex-col">
          {groups.map((g) => {
            const label = g.name.trim() || t('plan.newGroup')
            const names = g.categoryIds.flatMap((c) => nameOf.get(c) ?? [])
            return (
              <li key={g.key} className="border-b border-border-subtle">
                <div className="flex min-h-[68px] items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={open === g.key}
                    onClick={() => setOpen((o) => (o === g.key ? null : g.key))}
                    className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none focus-visible:underline"
                  >
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: projectColor(g.color) }}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-1.5 text-md font-medium">
                        <span className="truncate">{label}</span>
                        <icons.chevronDown
                          size={12}
                          className={cn(
                            'shrink-0 text-fg-subtle transition-transform',
                            open === g.key && 'rotate-180',
                          )}
                        />
                      </span>
                      <span className="truncate text-sm text-fg-muted">
                        {[euros(g.targetPct), names.join(', ') || t('plan.noCategories')]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </button>
                  <IconButton
                    aria-label={t('plan.less', { name: label })}
                    icon={<span className="text-xl leading-none">−</span>}
                    variant="secondary"
                    disabled={g.targetPct === 0}
                    onClick={() => setGroups((gs) => stepTarget(gs, g.key, -STEP))}
                    className="size-11"
                  />
                  <output className="w-12 text-center text-lg font-semibold tabular">
                    {percentText(g.targetPct / 100)}
                  </output>
                  <IconButton
                    aria-label={t('plan.more', { name: label })}
                    icon={<icons.plus />}
                    variant="secondary"
                    disabled={total >= 100}
                    onClick={() => setGroups((gs) => stepTarget(gs, g.key, STEP))}
                    className="size-11"
                  />
                </div>
                {open === g.key ? (
                  <div className="flex flex-col gap-4 pt-1 pb-4">
                    <TextField
                      label={t('name')}
                      size="lg"
                      value={g.name}
                      maxLength={60}
                      autoComplete="off"
                      onChange={(e) => {
                        change(g.key, { name: e.target.value })
                        setFailed(false)
                      }}
                      error={failed && !g.name.trim() ? t('nameIt') : undefined}
                    />
                    <SwatchPicker
                      legend={t('color')}
                      name={`group-color-${g.key}`}
                      value={asColor(g.color)}
                      options={COLORS}
                      onChange={(color) => change(g.key, { color })}
                    />
                    <fieldset>
                      <legend className="mb-1.5 text-xs font-medium text-fg-muted">
                        {t('plan.categories')}
                      </legend>
                      <div className="flex flex-wrap gap-1.5">
                        {spending.map((c) => {
                          const on = g.categoryIds.includes(c.id)
                          return (
                            <button
                              key={c.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => setGroups((gs) => toggleCategory(gs, g.key, c.id))}
                              className={cn(
                                'inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm outline-none transition-colors focus-visible:outline-2 focus-visible:outline-accent md:h-9',
                                on
                                  ? 'border-transparent bg-accent-soft font-medium text-accent'
                                  : 'border-border-strong text-fg-muted hover:bg-surface-hover',
                              )}
                            >
                              {on ? <Icon name="check" size={13} /> : null}
                              {c.name}
                            </button>
                          )
                        })}
                      </div>
                    </fieldset>
                    <Button
                      variant="danger"
                      onClick={() => setGroups((gs) => gs.filter((x) => x.key !== g.key))}
                      className="self-start"
                    >
                      {t('plan.removeGroup')}
                    </Button>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
        {groups.length < MAX_GROUPS ? (
          <button
            type="button"
            onClick={() => {
              const key = newKey()
              const used = new Set(groups.map((g) => g.color))
              const color = COLORS.find((c) => !used.has(c.value))?.value ?? 'gray'
              setGroups((gs) => [...gs, { key, name: '', color, targetPct: 0, categoryIds: [] }])
              setFailed(false)
              setOpen(key)
            }}
            className="mt-1 h-11 cursor-pointer self-start text-base font-medium text-accent hover:text-accent-hover"
          >
            {t('plan.addGroup')}
          </button>
        ) : null}
        {groups.length && loose.length ? (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-fg-subtle">
            {t('plan.loose')}
            {loose.map((c) => (
              <Chip key={c.id}>{c.name}</Chip>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg bg-bg px-4 py-3">
        <span className="flex flex-col">
          <span className="font-medium">{t('plan.keepAtLeast')}</span>
          {base ? (
            <span className="text-sm text-fg-muted">
              {t('plan.perMonth', { amount: euros(keep) })}
            </span>
          ) : null}
        </span>
        <output className="text-2xl font-semibold text-accent tabular">
          {percentText(keep / 100)}
        </output>
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="text-base">{t('plan.cutoff')}</span>
          <span className="text-xs text-fg-subtle">{t('plan.cutoffHint')}</span>
        </span>
        <SelectMenu
          label={t('plan.cutoff')}
          large
          value={day === null ? NEVER : String(day)}
          onChange={(v) => setDay(v === NEVER ? null : Number(v))}
          options={[
            { value: NEVER, label: t('plan.cutoffNever') },
            ...[...new Set([...CUTOFF_DAYS, ...(cutoffDay ? [cutoffDay] : [])])]
              .sort((a, b) => a - b)
              .map((d) => ({ value: String(d), label: t('plan.cutoffDay', { day: d }) })),
          ]}
          className="shrink-0"
        />
      </div>

      <Button
        type="submit"
        variant="primary"
        size="lg"
        disabled={saving || (groups.length === 0 && saved.length === 0)}
      >
        {t('plan.save')}
      </Button>
    </form>
  )
}
