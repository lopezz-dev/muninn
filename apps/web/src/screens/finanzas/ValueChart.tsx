import type { PortfolioHistoryPoint } from '@muninn/core'
import { cn, SegmentedControl } from '@muninn/ui'
import { useQuery } from '@tanstack/react-query'
import { type PointerEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ghost } from '../../components/Page'
import { intlLocale } from '../../i18n'
import { amountText } from '../../lib/finance'
import { historyQuery } from '../../lib/finance-queries'
import { signedPct, toneOf } from '../../lib/invest'
import { useMuninn } from '../../lib/muninn'

export const RANGES = ['1w', '1m', '3m', '1y', 'max'] as const
export type Range = (typeof RANGES)[number]

/** Primer día de un rango contado hacia atrás desde `today` (`null` en «Máx»: desde la primera operación). */
export function rangeFrom(range: Range, today: string): string | null {
  if (range === 'max') return null
  const d = new Date(`${today}T00:00:00Z`)
  if (range === '1w') d.setUTCDate(d.getUTCDate() - 7)
  else d.setUTCMonth(d.getUTCMonth() - (range === '1m' ? 1 : range === '3m' ? 3 : 12))
  return d.toISOString().slice(0, 10)
}

const W = 800
const H = 160
const PAD = 10

const dayText = (date: string) =>
  new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  )

/** Coordenadas de la serie en el `viewBox` (W × H): valor y aportado comparten escala. */
function layout(points: PortfolioHistoryPoint[]) {
  const all = points.flatMap((p) => [p.value, p.contributed])
  let lo = Math.min(...all)
  let hi = Math.max(...all)
  if (hi === lo) {
    lo -= 100
    hi += 100
  }
  const margin = (hi - lo) * 0.08
  lo -= margin
  hi += margin
  const x = (i: number) => (points.length === 1 ? W / 2 : (i / (points.length - 1)) * W)
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo)) * (H - 2 * PAD)
  const line = (pick: (p: PortfolioHistoryPoint) => number) =>
    points.length === 1
      ? `M0 ${y(pick(points[0] as PortfolioHistoryPoint))}H${W}`
      : points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(pick(p)).toFixed(1)}`).join('')
  return { x, y, value: line((p) => p.value), contributed: line((p) => p.contributed) }
}

/**
 * Evolución del valor de la cartera (lienzo «Muninn — Inversiones»): la línea del valor y, discontinua, lo aportado,
 * con los rangos 1S · 1M · 3M · 1A · Máx. El color sigue a la ganancia del periodo, no a las aportaciones.
 */
export function ValueChart({
  accountId,
  today,
  range,
  onRangeChange,
}: {
  accountId: string | null
  today: string
  /** Lo guarda la pantalla: así no vuelve a 1M al cambiar de cuenta. */
  range: Range
  onRangeChange: (range: Range) => void
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const history = useQuery(historyQuery(m, accountId, rangeFrom(range, today)))
  const [hover, setHover] = useState<number | null>(null)
  const points = history.data?.points ?? []
  const first = points[0]
  const last = points.at(-1)

  const picker = (
    <SegmentedControl
      aria-label={t('invest.chart.range')}
      value={range}
      onValueChange={(r) => {
        onRangeChange(r)
        setHover(null)
      }}
      options={RANGES.map((r) => ({
        value: r,
        label: (
          <span title={t(`invest.chart.rangeNames.${r}`)}>{t(`invest.chart.ranges.${r}`)}</span>
        ),
      }))}
      className="self-start"
    />
  )

  if (!history.data) {
    return (
      <div className="flex flex-col gap-3">
        <Ghost className="h-40" />
        {picker}
      </div>
    )
  }
  if (!first || !last) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('invest.chart.empty')}</p>
        {picker}
      </div>
    )
  }

  const geo = layout(points)
  const periodGain = last.gain - first.gain
  const tone = toneOf(periodGain)
  const shown = hover === null ? null : points[hover]
  const unpriced = points.some((p) => !p.priced)

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    setHover(Math.round(ratio * (points.length - 1)))
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
        <span className={cn('font-mono tabular', tone)}>
          {t('invest.chart.change', {
            amount: amountText(periodGain),
            pct: signedPct(first.value > 0 ? periodGain / first.value : null),
          })}
        </span>
        <span className="flex items-center gap-3 text-fg-subtle">
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn('h-0.5 w-3 rounded-full bg-current', tone)} />
            {t('invest.chart.value')}
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="w-3 border-t border-dashed border-fg-subtle" />
            {t('invest.chart.contributed')}
          </span>
        </span>
      </div>
      <p
        aria-hidden="true"
        className={cn(
          'h-4 font-mono text-xs text-fg-muted tabular transition-opacity',
          shown ? 'opacity-100' : 'opacity-0',
        )}
      >
        {shown
          ? t('invest.chart.hover', {
              date: dayText(shown.date),
              value: amountText(shown.value, 'none'),
              contributed: amountText(shown.contributed, 'none'),
            })
          : ' '}
      </p>
      <div
        className="relative h-40 touch-pan-y"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <svg
          role="img"
          aria-label={t('invest.chart.label', {
            from: dayText(first.date),
            to: dayText(last.date),
            start: amountText(first.value, 'none'),
            end: amountText(last.value, 'none'),
          })}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block size-full overflow-visible"
        >
          <path
            d={geo.contributed}
            fill="none"
            stroke="currentColor"
            strokeWidth={1}
            strokeDasharray="3 5"
            vectorEffect="non-scaling-stroke"
            className="text-fg-subtle"
          />
          <path
            d={geo.value}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            className={tone}
          />
        </svg>
        {shown && hover !== null ? (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-border-strong"
              style={{ left: `${(geo.x(hover) / W) * 100}%` }}
            />
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-surface',
                tone,
              )}
              style={{
                left: `${(geo.x(hover) / W) * 100}%`,
                top: `${(geo.y(shown.value) / H) * 100}%`,
              }}
            />
          </>
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current',
              tone,
            )}
            style={{
              left: `${(geo.x(points.length - 1) / W) * 100}%`,
              top: `${(geo.y(last.value) / H) * 100}%`,
            }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {picker}
        {unpriced ? (
          <span className="text-xs text-fg-subtle">{t('invest.chart.unpriced')}</span>
        ) : null}
      </div>
    </div>
  )
}
