import type { Muninn } from '@muninn/core'

/**
 * Datos de ejemplo para la demo, solo en desarrollo (`?seed` en la URL). Sirven para revisar la interfaz con
 * pantallas llenas: proyectos con tareas en todas las columnas, notas en árbol, finanzas de tres meses y una cartera.
 */
export async function seedDemo(m: Muninn) {
  const today = m.today()
  const day = (delta: number) => {
    const d = new Date(`${today}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + delta)
    return d.toISOString().slice(0, 10)
  }

  await m.settings.update({ enabledModules: ['tasks', 'notes', 'finance', 'github', 'news'] })

  // Proyectos y tareas
  const web = await m.projects.create({
    name: 'Rediseño de la web',
    description: 'Nueva web de la consulta: reservas en línea, blog y ficha de cada fisio.',
    color: 'teal',
  })
  const casa = await m.projects.create({
    name: 'Reforma del piso',
    description: 'Cocina y baño antes de verano.',
    color: 'amber',
  })
  await m.projects.create({ name: 'Viaje a Japón', color: 'pink' })

  const cols = await m.columns.list(web.id)
  const byKind = (k: string) => cols.find((c) => c.kind === k)?.id
  const tasks: Parameters<Muninn['tasks']['create']>[0][] = [
    {
      projectId: web.id,
      title: 'Elegir proveedor de reservas',
      priority: 'high',
      dueDate: day(2),
      labels: ['investigación'],
      checklist: ['Comparar Doctoralia y Cliniccloud', 'Pedir precios', 'Decidir con Marta'],
    },
    {
      projectId: web.id,
      title: 'Fotos del equipo para la ficha de cada fisio',
      priority: 'medium',
      dueDate: day(9),
      labels: ['contenido'],
    },
    {
      projectId: web.id,
      title: 'Textos de la página de servicios',
      priority: 'low',
      labels: ['contenido'],
      description:
        'Fisioterapia deportiva, suelo pélvico, pilates terapéutico y punción seca. Tono cercano, sin tecnicismos.',
    },
    {
      projectId: web.id,
      title: 'Migrar el dominio a Vercel',
      priority: 'urgent',
      dueDate: day(-1),
      labels: ['técnico'],
      columnId: byKind('in_progress'),
    },
    {
      projectId: web.id,
      title: 'Maqueta de la portada en móvil',
      priority: 'high',
      dueDate: day(1),
      columnId: byKind('in_progress'),
      checklist: ['Cabecera', 'Bloque de reservas', 'Opiniones', 'Pie'],
    },
    {
      projectId: web.id,
      title: 'Revisar la política de privacidad con la gestoría',
      priority: 'medium',
      dueDate: day(5),
      columnId: byKind('review'),
    },
    {
      projectId: web.id,
      title: 'Logo en SVG y favicon',
      priority: 'low',
      columnId: byKind('done'),
    },
    {
      projectId: web.id,
      title: 'Inventario de páginas de la web antigua',
      columnId: byKind('done'),
    },
    {
      projectId: web.id,
      title: 'Blog: 5 artículos para el lanzamiento',
      priority: 'low',
      columnId: byKind('backlog'),
      labels: ['contenido'],
    },
    {
      projectId: web.id,
      title: 'Medir la velocidad con Lighthouse',
      columnId: byKind('backlog'),
      labels: ['técnico'],
    },
  ]
  for (const t of tasks) await m.tasks.create(t)
  const casaCols = await m.columns.list(casa.id)
  const casaTodo = casaCols.find((c) => c.kind === 'todo')?.id
  for (const [title, due] of [
    ['Pedir tres presupuestos de cocina', day(3)],
    ['Elegir azulejos del baño', day(12)],
    ['Llamar al administrador por la obra', day(0)],
  ] as const) {
    await m.tasks.create({ projectId: casa.id, title, dueDate: due, columnId: casaTodo })
  }

  // Notas
  const carpeta = await m.notes.create({ title: 'Trabajo', kind: 'folder' })
  await m.notes.create({
    title: 'Reunión con Marta, lunes',
    parentId: carpeta.id,
    content:
      '## Decisiones\n\n- La web sale en marzo.\n- Reservas con Cliniccloud si baja el precio.\n\n## Pendiente\n\n- [ ] Enviarle el presupuesto\n- [x] Fotos del local\n\n> Ojo con los textos legales: los revisa la gestoría.',
    pinned: true,
  })
  await m.notes.create({
    title: 'Ideas para el blog',
    parentId: carpeta.id,
    content:
      '1. Ejercicios para la espalda en la oficina\n2. Cuándo ir al fisio tras una lesión\n3. Mitos del estiramiento',
  })
  const personal = await m.notes.create({ title: 'Personal', kind: 'folder' })
  await m.notes.create({
    title: 'Libros de 2026',
    parentId: personal.id,
    content: '- *El infinito en un junco*, Irene Vallejo\n- *Klara y el Sol*, Kazuo Ishiguro',
  })
  await m.notes.create({
    title: 'Recetas que funcionan',
    content: '### Lentejas de la abuela\n\nSofrito largo, laurel y pimentón de la Vera al final.',
  })

  // Finanzas
  const nomina = await m.finance.accounts.create({
    name: 'Cuenta nómina',
    kind: 'checking',
    color: 'blue',
    initialBalance: 284_530,
  })
  const hucha = await m.finance.accounts.create({
    name: 'Hucha',
    kind: 'savings',
    color: 'green',
    initialBalance: 1_250_000,
    goal: 2_000_000,
  })
  const broker = await m.finance.accounts.create({
    name: 'Bróker',
    kind: 'investment',
    color: 'violet',
  })
  const cats = await m.finance.categories.list()
  const cat = (name: RegExp, kind: 'expense' | 'income') =>
    cats.find((c) => c.kind === kind && name.test(c.name))?.id ??
    cats.find((c) => c.kind === kind)?.id
  const gastos: [number, string, RegExp, number][] = [
    [8_642, 'Mercadona', /comida|super|aliment/i, -1],
    [3_290, 'Gasolinera Repsol', /transp|coche/i, -2],
    [1_290, 'Netflix', /ocio|suscrip/i, -4],
    [65_000, 'Alquiler', /casa|hogar|vivienda/i, -6],
    [4_710, 'Cena en Casa Lucio', /restaur|ocio/i, -8],
    [2_399, 'Farmacia', /salud/i, -11],
    [12_480, 'Zapatillas de running', /ropa|compras/i, -15],
  ]
  for (const month of [0, -30, -60]) {
    await m.finance.transactions.create({
      kind: 'income',
      amount: 245_000,
      date: day(month - 3),
      accountId: nomina.id,
      categoryId: cat(/nómina|salario/i, 'income'),
      concept: 'Nómina',
    })
    for (const [amount, concept, re, d] of gastos) {
      if (day(month + d) > today) continue
      await m.finance.transactions.create({
        kind: 'expense',
        amount: amount + Math.abs(month) * 7,
        date: day(month + d),
        accountId: nomina.id,
        categoryId: cat(re, 'expense'),
        concept,
      })
    }
    await m.finance.transactions.create({
      kind: 'transfer',
      amount: 40_000,
      date: day(month - 2),
      accountId: nomina.id,
      toAccountId: hucha.id,
      concept: 'Ahorro del mes',
    })
  }
  await m.finance.subscriptions.create({
    name: 'Spotify',
    amount: 1_199,
    frequency: 'monthly',
    accountId: nomina.id,
    nextDate: day(4),
  })
  await m.finance.subscriptions.create({
    name: 'iCloud+',
    amount: 299,
    frequency: 'monthly',
    accountId: nomina.id,
    nextDate: day(17),
  })

  // Inversiones
  const vwce = await m.invest.instruments.create({
    symbol: 'VWCE',
    name: 'Vanguard FTSE All-World',
    isin: 'IE00BK5BQT80',
    assetClass: 'etf',
    currency: 'EUR',
    exchange: 'XETRA',
  })
  const aapl = await m.invest.instruments.create({
    symbol: 'AAPL',
    name: 'Apple',
    assetClass: 'stock',
    currency: 'USD',
    exchange: 'NASDAQ',
  })
  await m.invest.trades.create({
    accountId: broker.id,
    instrumentId: vwce.id,
    kind: 'buy',
    date: day(-90),
    quantity: 40_000_000,
    amount: 472_000,
  })
  await m.invest.trades.create({
    accountId: broker.id,
    instrumentId: vwce.id,
    kind: 'buy',
    date: day(-30),
    quantity: 10_000_000,
    amount: 124_300,
  })
  await m.invest.trades.create({
    accountId: broker.id,
    instrumentId: aapl.id,
    kind: 'buy',
    date: day(-60),
    quantity: 8_000_000,
    amount: 158_400,
    fxRate: 1_085_000,
  })
  const prices = []
  for (let i = 90; i >= 0; i -= 3) {
    const wave = Math.sin(i / 9) * 0.03
    prices.push({
      instrumentId: vwce.id,
      date: day(-i),
      price: Math.round((118 + (90 - i) * 0.09 + wave * 118) * 1_000_000),
    })
    prices.push({
      instrumentId: aapl.id,
      date: day(-i),
      price: Math.round((212 + (90 - i) * 0.21 - wave * 212) * 1_000_000),
    })
  }
  await m.invest.prices.set(prices)
}
