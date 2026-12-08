export const categoryIcons = Object.freeze({
  tag:'Etiqueta', home:'Casa', card:'Cartão', cart:'Compras', car:'Carro', bolt:'Energia',
  water:'Água', wifi:'Internet', heart:'Saúde', wallet:'Carteira', food:'Alimentação',
  bank:'Banco', coffee:'Café', gift:'Presente', book:'Estudos', plane:'Viagem'
})
export const kinds = ['Receita', 'Despesa', 'Cartão', 'Empréstimo', 'Recorrente']
export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(new Date())
const validText = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit
const date = value => typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const id = value => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
const unique = rows => new Set(rows.map(row => row.id)).size === rows.length
const validParts = (parts, count) => Array.isArray(parts) && parts.length <= count &&
  new Set(parts).size === parts.length && parts.every(part => integer(part, 0, count - 1))
const validShortcutIds = ids => Array.isArray(ids) && ids.length <= 112 &&
  new Set(ids).size === ids.length && ids.every(value => typeof value === 'string' &&
    /^(preset:[a-z]+|category:[0-9a-f-]{36})$/.test(value))

export function shortcutLayout(ids, saved) {
  const available = new Set(ids)
  const order = (saved?.order ?? []).filter(id => available.has(id))
  const known = new Set(order)
  return {
    order: [...order, ...ids.filter(id => !known.has(id))],
    hidden: (saved?.hidden ?? []).filter(id => available.has(id))
  }
}

export function validate(data) {
  if (!data || !Array.isArray(data.entries) || !Array.isArray(data.cards) ||
      !Array.isArray(data.categories) || data.entries.length > 1000 ||
      data.cards.length > 100 || data.categories.length > 100) return false
  if (data.shortcuts !== undefined && (!data.shortcuts ||
      !validShortcutIds(data.shortcuts.order) || !validShortcutIds(data.shortcuts.hidden))) return false
  if (!data.cards.every(c => c && id(c.id) && validText(c.name, 60) && integer(c.limit, 0, 1000000000))) return false
  if (!data.categories.every(c => c && id(c.id) && validText(c.name, 60) &&
      (c.icon === undefined || (typeof c.icon === 'string' && Object.hasOwn(categoryIcons,c.icon))))) return false
  const cards = new Set(data.cards.map(c => c.id))
  const categories = new Set(data.categories.map(c => c.id))
  return unique(data.cards) && unique(data.categories) && data.entries.every(e =>
    e && id(e.id) && validText(e.name, 120) && kinds.includes(e.kind) && date(e.date) &&
    integer(e.amount, 1, 1000000000) && integer(e.parts, 1, 360) &&
    (!e.category || categories.has(e.category)) &&
    (e.kind === 'Cartão' ? cards.has(e.card) : e.card === '') &&
    validParts(e.paid, e.parts) &&
    (e.excluded === undefined || (validParts(e.excluded, e.parts) &&
      e.paid.every(part => !e.excluded.includes(part)))) &&
    (!['Receita','Despesa'].includes(e.kind) || e.parts === 1) &&
    (e.kind === 'Recorrente' || e.amount >= e.parts)
  ) && unique(data.entries)
}

export function addMonths(date, offset) {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(Date.UTC(y, m + offset, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + offset, Math.min(last, d))).toISOString().slice(0, 10)
}

export function occurrences(entries, start, end) {
  const rows = []
  for (const entry of entries) {
    for (let part = 0; part < entry.parts; part += 1) {
      const date = addMonths(entry.date, part)
      if (date > end) break
      if (date < start || entry.excluded?.includes(part)) continue
      const amount = entry.kind === 'Recorrente' ? entry.amount :
        Math.floor(entry.amount / entry.parts) + Number(part < entry.amount % entry.parts)
      rows.push({ entry, part, date, amount, paid: entry.paid.includes(part) })
    }
  }
  return rows.sort((a,b) => a.date.localeCompare(b.date) || a.entry.name.localeCompare(b.entry.name))
}

export function excludeOccurrence(entries, id, part) {
  return entries.flatMap(entry => {
    if (entry.id !== id || entry.excluded?.includes(part)) return [entry]
    const excluded = [...(entry.excluded ?? []), part]
    if (excluded.length === entry.parts) return []
    return [{...entry, excluded, paid:entry.paid.filter(value => value !== part)}]
  })
}

export function upcomingExpenses(entries, from, days = 3) {
  const end = new Date(from + 'T00:00:00Z')
  end.setUTCDate(end.getUTCDate() + days)
  return occurrences(entries,from,end.toISOString().slice(0,10))
    .filter(row => !row.paid && row.entry.kind !== 'Receita')
}

export function monthlyOccurrences(entries, month) {
  const start = month + '-01'
  const nextMonth = addMonths(start, 1)
  return occurrences(entries, start, nextMonth).filter(row => row.date < nextMonth)
}

export function groupOccurrencesByCategory(rows, categories) {
  const names = new Map(categories.map(category => [category.id,category.name]))
  const groups = new Map()
  for (const row of rows) {
    const id = names.has(row.entry.category) ? row.entry.category : ''
    if (!groups.has(id)) groups.set(id,[])
    groups.get(id).push(row)
  }
  return [...groups].sort(([a],[b]) =>
    Number(!a) - Number(!b) || (names.get(a) ?? '').localeCompare(names.get(b) ?? '', 'pt-BR'))
    .map(([id,items]) => ({name:names.get(id) ?? 'Sem categoria',rows:items}))
}

export function totals(rows) {
  let income = 0
  let expenses = 0
  let realized = 0
  for (const row of rows) {
    const isIncome = row.entry.kind === 'Receita'
    if (isIncome) income += row.amount
    else expenses += row.amount
    if (row.paid) realized += isIncome ? row.amount : -row.amount
  }
  return {income, expenses, realized}
}

export function monthlyProjection(entries, month) {
  const start = month + '-01'
  const rows = occurrences(entries, start, addMonths(start, 12))
  let cumulative = 0
  return Array.from({length:12}, (_,index) => {
    const key = addMonths(start, index).slice(0,7)
    const {income,expenses} = totals(rows.filter(row => row.date.startsWith(key)))
    cumulative += income - expenses
    return {month:key, income, expenses, cumulative}
  })
}
