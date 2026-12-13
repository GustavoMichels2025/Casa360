import {categoryIcons, excludeOccurrence, groupOccurrencesByCategory, kinds, monthlyOccurrences, monthlyProjection, occurrences, shortcutLayout, today, totals, upcomingExpenses, validate} from './model.js?v=historico1'

const byId = id => document.getElementById(id)
const entry = byId('entry')
const month = byId('month')
const status = byId('status')
const categoryDialog = byId('category-dialog')
const categoryStatus = byId('category-status')
const shortcutDialog = byId('shortcut-dialog')
const shortcutStatus = byId('shortcut-status')
const categoryForm = byId('category')
const categoryToEdit = byId('category-to-edit')
const money = new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'})
const brl = cents => money.format(cents / 100)
const dateBR = date => date.split('-').reverse().join('/')
const cents = value => Math.round(Number(value) * 100)

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const symbol = document.createElementNS(svg.namespaceURI, 'use')
  svg.classList.add('icon')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  symbol.setAttribute('href', '/icons.svg#' + name)
  svg.append(symbol)
  return svg
}

for (const label of document.querySelectorAll('[data-icon]')) {
  label.prepend(icon(label.dataset.icon))
}

let state
let busy = false
let amountsHidden = false
let pendingCategory = ''
let paymentChosen = false
let dueDate
let shortcutDraft
let registrationPage = 1
const tilePresets = [
  ['Moradia','home','amber','Despesa'],
  ['Cartão de crédito','card','violet','Cartão'],
  ['Supermercado','cart','green','Despesa'],
  ['Combustível','car','blue','Despesa'],
  ['Energia','bolt','rose','Despesa'],
  ['Água','water','amber','Despesa'],
  ['Internet','wifi','violet','Despesa'],
  ['Saúde','heart','green','Despesa'],
  ['Receitas','wallet','blue','Receita'],
  ['Alimentação','food','rose','Despesa'],
  ['Empréstimos','bank','amber','Empréstimo'],
  ['Outros','more','violet','Despesa']
]
const sameCategory = (a,b) => a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR')

function showView(view) {
  const registrationView = view === 'registrations'
  byId('finance-intro').hidden = registrationView
  byId('finance-balance').hidden = registrationView
  for (const panel of document.querySelectorAll('[data-view]')) {
    panel.hidden = !panel.dataset.view.split(' ').includes(view)
  }
  for (const button of byId('views').querySelectorAll('button')) {
    if (button.dataset.viewLink === view) button.setAttribute('aria-current','page')
    else button.removeAttribute('aria-current')
  }
}

byId('views').onclick = event => {
  const view = event.target.closest('[data-view-link]')?.dataset.viewLink
  if (!view || (view === 'registrations' && !state?.canViewRegistrations)) return
  showView(view)
  if (view === 'registrations') refreshRegistrations()
}

const registrationNumber = new Intl.NumberFormat('pt-BR')
const registrationDate = new Intl.DateTimeFormat('pt-BR', {
  dateStyle:'short', timeStyle:'short', timeZone:'America/Sao_Paulo'
})

function refreshRegistrations(page = 1) {
  if (!state?.canViewRegistrations) return
  run(async () => {
    const button = byId('refresh-registrations')
    const loading = byId('registration-loading')
    button.disabled = true
    loading.hidden = false
    try {
      const summary = await api('registration-summary&page=' + page)
      for (const key of ['total','today','week']) {
        byId('registrations-' + key).textContent = registrationNumber.format(summary[key])
      }
      byId('registration-metrics').hidden = false
      if (!Array.isArray(summary.contacts)) throw new Error('A lista de contatos está indisponível. Toque em Atualizar para tentar novamente.')
      const rows = byId('registration-contact-rows')
      rows.replaceChildren()
      for (const contact of summary.contacts) {
        appendRow(rows,contact.email,registrationDate.format(new Date(contact.created_at)))
      }
      byId('registration-contact-empty').hidden = summary.contacts.length > 0
      byId('registration-contact-table').hidden = summary.contacts.length === 0
      registrationPage = summary.page
      const pageCount = Math.max(1,Math.ceil(summary.total / summary.pageSize))
      byId('registration-page').textContent = registrationPage + ' de ' + pageCount
      byId('registration-pages').hidden = pageCount === 1
      byId('registration-previous').disabled = registrationPage === 1
      byId('registration-next').disabled = registrationPage === pageCount
      byId('registrations-updated').textContent = 'Atualizado em ' + registrationDate.format(new Date())
    } finally {
      loading.hidden = true
      button.disabled = false
    }
  })
}

function refreshVisibleRegistrations() {
  if (state?.canViewRegistrations && !byId('registrations-panel').hidden) refreshRegistrations()
}

byId('refresh-registrations').onclick = () => refreshRegistrations()
byId('registration-previous').onclick = () => refreshRegistrations(registrationPage - 1)
byId('registration-next').onclick = () => refreshRegistrations(registrationPage + 1)

function tile(label, name, tone, callback) {
  const button = document.createElement('button')
  button.type = 'button'
  const badge = document.createElement('span')
  badge.className = 'quick-badge tone-' + tone
  badge.append(icon(name))
  button.append(badge, label)
  button.onclick = callback
  return button
}

function openQuickEntry(label, kind, category) {
  resetEntry()
  entry.elements.kind.value = kind
  if (category) entry.elements.category.value = category.id
  else if (kind === 'Despesa' && label !== 'Outros') {
    pendingCategory = label
    entry.elements.category.add(new Option(label, 'quick-default', false, true))
  }
  if (kind === 'Despesa' && label !== 'Outros') entry.elements.name.value = label
  syncEntry()
  byId('entry-panel').open = true
  const field = kind === 'Cartão' ? entry.elements.card :
    entry.elements.name.value ? entry.elements.amount : entry.elements.name
  field.focus()
}

function shortcutsFor(categories) {
  const presets = tilePresets.map(([label, name, tone, kind]) => {
    const category = categories.find(item => sameCategory(item.name,label))
    return {id:'preset:' + name,label,name:category?.icon ?? name,tone,kind,category}
  })
  const custom = categories.filter(category => !tilePresets.some(([label]) => sameCategory(category.name,label)))
    .map(category => ({
      id:'category:' + category.id,label:category.name,name:category.icon ?? 'tag',tone:'green',kind:'Despesa',category
    }))
  return new Map([...presets,...custom].map(shortcut => [shortcut.id,shortcut]))
}

function renderTiles(categories) {
  const shortcuts = shortcutsFor(categories)
  const {order,hidden} = shortcutLayout([...shortcuts.keys()],state.data.shortcuts)
  const tiles = order.filter(id => !hidden.includes(id)).map(id => {
    const {label,name,tone,kind,category} = shortcuts.get(id)
    return tile(label,name,tone,() => openQuickEntry(label,kind,category))
  })
  const addCategory = tile('Nova categoria','plus','green',() => {
    categoryToEdit.value = ''
    byId('manage-categories').open = false
    loadCategoryForm()
    categoryStatus.textContent = ''
    categoryDialog.showModal()
    categoryForm.elements.name.focus()
  })
  addCategory.id = 'add-category'
  byId('quick-actions').replaceChildren(...tiles,addCategory)
}

function shortcutButton(label, shortcut, callback) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'secondary'
  button.textContent = label
  button.setAttribute('aria-label',label + ' ' + shortcut)
  button.onclick = callback
  return button
}

function renderShortcutOrder(focusLabel) {
  const shortcuts = shortcutsFor(state.data.categories)
  const {order,hidden} = shortcutDraft
  const visible = order.filter(id => !hidden.includes(id))
  const row = (id, buttons) => {
    const item = document.createElement('li')
    const title = document.createElement('span')
    const shortcut = shortcuts.get(id)
    title.className = 'icon-label'
    title.append(icon(shortcut.name),shortcut.label)
    const controls = document.createElement('div')
    controls.className = 'shortcut-controls'
    controls.append(...buttons)
    item.append(title,controls)
    return item
  }
  byId('shortcut-order').replaceChildren(...visible.map((id,index) => {
    const {label} = shortcuts.get(id)
    const move = (offset,button) => {
      const current = order.indexOf(id)
      const next = order.indexOf(visible[index + offset])
      ;[order[current],order[next]] = [order[next],order[current]]
      renderShortcutOrder(button.getAttribute('aria-label'))
    }
    const up = shortcutButton('Subir',label,() => move(-1,up))
    const down = shortcutButton('Descer',label,() => move(1,down))
    up.disabled = index === 0
    down.disabled = index === visible.length - 1
    const remove = shortcutButton('Remover',label,() => {
      hidden.push(id)
      renderShortcutOrder('Restaurar ' + label)
    })
    return row(id,[up,down,remove])
  }))
  byId('shortcut-hidden').replaceChildren(...hidden.map(id => {
    const {label} = shortcuts.get(id)
    return row(id,[shortcutButton('Restaurar',label,() => {
      shortcutDraft.hidden = hidden.filter(value => value !== id)
      renderShortcutOrder('Remover ' + label)
    })])
  }))
  byId('shortcut-empty').hidden = visible.length > 0
  byId('removed-shortcuts').hidden = hidden.length === 0
  if (focusLabel) {
    const button = [...shortcutDialog.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === focusLabel)
    if (button?.disabled) button.parentElement.querySelector('button:not(:disabled)')?.focus()
    else button?.focus()
  }
}

byId('organize-shortcuts').onclick = () => {
  const ids = [...shortcutsFor(state.data.categories).keys()]
  shortcutDraft = shortcutLayout(ids,state.data.shortcuts)
  shortcutStatus.textContent = ''
  renderShortcutOrder()
  shortcutDialog.showModal()
}
byId('cancel-shortcuts').onclick = () => shortcutDialog.close()
byId('save-shortcuts').onclick = () => run(async () => {
  await save({...state.data,shortcuts:shortcutDraft})
  shortcutDialog.close()
  status.dataset.success = ''
  status.textContent = 'Atalhos atualizados.'
})

function renderUpcoming() {
  dueDate = today()
  const rows = upcomingExpenses(state.data.entries,dueDate)
  byId('due-empty').hidden = rows.length > 0
  byId('due-list').replaceChildren(...rows.map(({entry:item,date,amount}) => {
    const row = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'due-link'
    const title = document.createElement('strong')
    title.textContent = item.name
    const dateLabel = document.createElement('time')
    dateLabel.dateTime = date
    dateLabel.textContent = date === dueDate ? 'Hoje · ' + dateBR(date) : dateBR(date)
    const details = document.createElement('span')
    details.append(title,dateLabel)
    const value = document.createElement('span')
    value.textContent = amountsHidden ? '••••••' : brl(amount)
    button.append(details,value)
    button.onclick = () => {
      month.value = date.slice(0,7)
      render()
      showView('history')
      byId('monthly-entries').focus()
    }
    row.append(button)
    return row
  }))
}

function refreshUpcoming() {
  if (state && dueDate !== today()) renderUpcoming()
}
window.addEventListener('focus',refreshUpcoming)
document.addEventListener('visibilitychange',refreshUpcoming)
window.setInterval(refreshUpcoming,60000)

async function api(action, method = 'GET', data) {
  const response = await fetch('/.netlify/functions/api?action=' + action, {
    method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
  })
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error || 'Sessão indisponível.'), {status:response.status})
  return result
}

async function run(task) {
  if (busy) return
  busy = true
  status.textContent = ''
  delete status.dataset.success
  byId('access-status').textContent = ''
  categoryStatus.textContent = ''
  shortcutStatus.textContent = ''
  try { await task() } catch (error) {
    if (error.status === 401 && state) showAccess()
    const message = shortcutDialog.open ? shortcutStatus :
      categoryDialog.open ? categoryStatus : state ? status : byId('access-status')
    message.textContent = error.message
  } finally { busy = false }
}

function showAccess() {
  state = undefined
  byId('registrations-nav').hidden = true
  byId('registration-metrics').hidden = true
  byId('registration-contact-table').hidden = true
  byId('registration-contact-empty').hidden = true
  byId('registration-pages').hidden = true
  byId('registration-contact-rows').replaceChildren()
  registrationPage = 1
  byId('registrations-updated').textContent = ''
  for (const key of ['total','today','week']) byId('registrations-' + key).textContent = ''
  if (categoryDialog.open) categoryDialog.close()
  if (shortcutDialog.open) shortcutDialog.close()
  byId('workspace').hidden = true
  byId('logout').hidden = true
  byId('identity').textContent = ''
  byId('access').hidden = false
}

async function openWorkspace() {
  state = await api('ledger')
  byId('identity').textContent = state.email
  byId('registrations-nav').hidden = !state.canViewRegistrations
  byId('access').hidden = true
  byId('workspace').hidden = false
  byId('logout').hidden = false
  amountsHidden = false
  resetEntry()
  const wantsRegistrations = new URLSearchParams(window.location.search).get('painel') === 'cadastros'
  showView(wantsRegistrations && state.canViewRegistrations ? 'registrations' : 'home')
  render()
}

async function save(data) {
  if (!validate(data)) throw new Error('Confira os campos, valores, parcelas e referências do lançamento.')
  const {revision} = await api('ledger','PUT',{revision:state.revision,data})
  state = {...state, data, revision}
  render()
}

function action(label, callback) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'secondary'
  const names = {Editar:'edit', Excluir:'trash', Reabrir:'undo', 'Dar baixa':'check'}
  button.append(icon(names[label]), label)
  button.onclick = () => run(callback)
  return button
}

function appendRow(tbody, ...values) {
  const row = tbody.insertRow()
  for (const value of values) {
    const cell = row.insertCell()
    if (Array.isArray(value)) cell.append(...value)
    else cell.textContent = value
  }
  return row
}

function selectOptions(select, rows, empty) {
  const previous = select.value
  select.replaceChildren(...(empty ? [new Option(empty,'')] : []),
    ...rows.map(row => new Option(row.name,row.id)))
  if ([...select.options].some(option => option.value === previous)) select.value = previous
}

function syncEntry() {
  const kind = entry.elements.kind.value
  byId('cardLabel').hidden = kind !== 'Cartão'
  entry.elements.card.required = kind === 'Cartão'
  const single = kind === 'Receita' || kind === 'Despesa'
  byId('partsLabel').hidden = single
  const editing = Boolean(entry.elements.id.value)
  const checkbox = entry.elements.paidAtEntry
  byId('paidAtEntryLabel').hidden = editing
  checkbox.disabled = editing
  byId('paidAtEntryText').textContent = !single && Number(entry.elements.parts.value) > 1 ?
    'Primeiro vencimento já baixado' : 'Já baixado'
  if (!editing && !paymentChosen) {
    const due = entry.elements.date.value
    checkbox.checked = kind !== 'Receita' && Boolean(due) && due <= today()
  }
  byId('amountLabel').firstChild.textContent = kind === 'Recorrente' ? 'Valor mensal (R$)' : 'Valor total (R$)'
}

function resetEntry() {
  pendingCategory = ''
  paymentChosen = false
  entry.elements.category.querySelector('[value=quick-default]')?.remove()
  entry.reset()
  entry.elements.id.value = ''
  entry.elements.date.value = today()
  syncEntry()
}

function edit(item) {
  resetEntry()
  for (const key of ['id','name','kind','date','parts','card','category']) entry.elements[key].value = item[key]
  entry.elements.amount.value = (item.amount / 100).toFixed(2)
  syncEntry()
  entry.closest('details').open = true
  entry.elements.name.focus()
}

const toggleBalance = byId('toggle-balance')
toggleBalance.onclick = () => {
  amountsHidden = !amountsHidden
  render()
}

function renderBalance({income, expenses, realized}) {
  const display = amount => amountsHidden ? '••••••' : brl(amount)
  byId('balance-value').textContent = display(income - expenses)
  toggleBalance.setAttribute('aria-pressed', String(amountsHidden))
  toggleBalance.setAttribute('aria-label', amountsHidden ? 'Mostrar valores' : 'Ocultar valores')
  toggleBalance.firstElementChild.replaceChildren(icon(amountsHidden ? 'eye-off' : 'eye'))
  const amounts = [
    ['Receitas',income,'income','income-metric'],
    ['Despesas',expenses,'expense','expense-metric'],
    ['Resultado realizado',realized,'check','realized-metric']
  ]
  byId('summary').replaceChildren(...amounts.map(([label,amount,name,tone]) => {
    const metric = document.createElement('div')
    metric.className = 'metric ' + tone
    const title = document.createElement('span')
    title.className = 'icon-label'
    title.append(icon(name), label)
    const value = document.createElement('strong')
    value.textContent = display(amount)
    metric.append(title,value)
    return metric
  }))
}

function renderMonthlyEntries(rows,categories,cards) {
  const table = byId('entries')
  const grouped = byId('history-group').checked
  const selectedCategory = byId('history-category').value
  const categoryNames = new Map(categories.map(category => [category.id,category.name]))
  const cardNames = new Map(cards.map(card => [card.id,card.name]))
  const visibleRows = selectedCategory === 'uncategorized' ? rows.filter(row => !categoryNames.has(row.entry.category)) :
    selectedCategory ? rows.filter(row => row.entry.category === selectedCategory) : rows
  table.replaceChildren()
  if (!visibleRows.length) {
    const row = table.insertRow()
    row.className = 'history-empty'
    const cell = row.insertCell()
    cell.colSpan = 5
    cell.textContent = selectedCategory ? 'Nenhum lançamento nesta categoria no mês selecionado.' : 'Nenhum lançamento neste mês.'
    return
  }

  function renderEntry({entry:item,part,date,amount,paid}) {
    const toggle = action(paid?'Reabrir':'Dar baixa',async () => {
      const data = structuredClone(state.data)
      const target = data.entries.find(e=>e.id===item.id)
      target.paid = paid ? target.paid.filter(p=>p!==part) : [...target.paid,part]
      await save(data)
    })
    const subtitle = [item.kind, !grouped && categoryNames.get(item.category),
      cardNames.get(item.card), item.parts>1 ? (part+1)+'/'+item.parts : ''].filter(Boolean).join(' · ')
    const remove = action('Excluir',async () => {
      const subject = item.kind === 'Recorrente' ? 'esta ocorrência' :
        item.parts > 1 ? 'esta parcela' : 'este lançamento'
      if (!confirm('Excluir ' + subject + ' de ' + dateBR(date) + '?')) return
      await save({...state.data, entries:excludeOccurrence(state.data.entries,item.id,part)})
      if (entry.elements.id.value === item.id) resetEntry()
      status.dataset.success = ''
      status.textContent = 'Lançamento excluído.'
    })
    const row = appendRow(table,dateBR(date),item.name+' · '+subtitle,brl(amount),paid?'Realizado':'Pendente',
      [toggle,action('Editar',()=>edit(item)),remove])
    row.className = 'history-entry'
    row.setAttribute('role','row')
    for (const cell of row.cells) cell.setAttribute('role','cell')
  }

  if (!grouped) {
    visibleRows.forEach(renderEntry)
    return
  }
  for (const {name,rows:items} of groupOccurrencesByCategory(visibleRows,categories)) {
    const row = table.insertRow()
    row.className = 'history-category'
    const heading = document.createElement('th')
    heading.scope = 'row'
    heading.colSpan = 5
    const title = document.createElement('span')
    title.className = 'icon-label'
    title.append(icon('tag'),name)
    const detail = document.createElement('span')
    detail.className = 'history-category-summary'
    const {income,expenses} = totals(items)
    const amounts = [income && 'Receitas ' + brl(income),expenses && 'Despesas ' + brl(expenses)].filter(Boolean)
    const count = items.length === 1 ? '1 lançamento' : items.length + ' lançamentos'
    detail.textContent = [count,'Subtotal: ' + amounts.join(' · ')].join(' · ')
    heading.append(title,detail)
    row.append(heading)
    items.forEach(renderEntry)
  }
}

function render() {
  const {entries,cards,categories} = state.data
  selectOptions(entry.elements.card,cards,'Selecione')
  const quickSelected = entry.elements.category.value === 'quick-default'
  selectOptions(entry.elements.category,categories,'Sem categoria')
  if (pendingCategory) entry.elements.category.add(new Option(pendingCategory,'quick-default',false,quickSelected))
  const rows = monthlyOccurrences(entries,month.value)
  renderBalance(totals(rows))
  if (!byId('report-month').value) byId('report-month').value = month.value
  renderTiles(categories)
  renderUpcoming()
  const sortedCategories = [...categories].sort((a,b) => a.name.localeCompare(b.name,'pt-BR'))
  const categoryChoices = [...sortedCategories,{id:'uncategorized',name:'Sem categoria'}]
  selectOptions(byId('history-category'),categoryChoices,'Todas as categorias')
  selectOptions(byId('report-category'),categoryChoices,'Todas as categorias')
  const loans = entries.filter(item => item.kind === 'Empréstimo')
    .map(item => ({id:item.id,name:item.name + ' · ' + dateBR(item.date)}))
  selectOptions(byId('report-loan'),loans,'Selecione um empréstimo')
  renderMonthlyEntries(rows,categories,cards)
  const forecast = byId('forecast')
  forecast.replaceChildren()
  for (const period of monthlyProjection(entries,month.value)) {
    const {month:key,income,expenses,cumulative} = period
    appendRow(forecast,dateBR(key),brl(income),brl(expenses),brl(income-expenses),brl(cumulative))
  }
  const all = byId('allEntries')
  all.replaceChildren(...entries.map(item=>{
    const li = document.createElement('li')
    li.append(item.name + ' · ' + dateBR(item.date),action('Editar',()=>edit(item)),action('Excluir',async ()=>{
      if (confirm('Excluir o lançamento e todas as suas parcelas?'))
        await save({...state.data,entries:state.data.entries.filter(e=>e.id!==item.id)})
    }))
    return li
  }))
  renderCards(cards,item => {
    const used = entries.filter(e=>e.card===item.id).reduce((sum,e)=>{
      const open = occurrences([e],'2000-01-01','2130-01-01').filter(r=>!r.paid)
      return sum+open.reduce((value,r)=>value+r.amount,0)
    },0)
    return ' · limite '+brl(item.limit)+' · em aberto '+brl(used)+' · disponível '+brl(item.limit-used)
  })
  byId('manage-categories').hidden = categories.length === 0
  selectOptions(categoryToEdit,categories,'Selecione uma categoria')
}

function renderCards(items, label) {
  const field = byId('card')
  const list = byId('cards')
  list.replaceChildren(...items.map(item=>{
    const li = document.createElement('li')
    li.append(item.name+label(item),action('Editar',()=>{
      field.elements.id.value=item.id
      field.elements.name.value=item.name
      field.elements.limit.value=(item.limit/100).toFixed(2)
      field.elements.name.focus()
    }),action('Excluir',async ()=>{
      if (state.data.entries.some(e=>e.card===item.id)) throw new Error('Há lançamentos vinculados a este cadastro.')
      if (confirm('Excluir '+item.name+'?')) await save({...state.data,[list.id]:items.filter(e=>e.id!==item.id)})
    }))
    return li
  }))
}

entry.elements.kind.replaceChildren(...kinds.map(kind=>new Option(kind,kind)))
entry.elements.kind.onchange = syncEntry
entry.elements.date.oninput = syncEntry
entry.elements.parts.oninput = syncEntry
entry.elements.paidAtEntry.onchange = () => { paymentChosen = true }
byId('cancel').onclick = resetEntry
month.value = today().slice(0,7)
month.onchange = () => { if (month.validity.valid && month.value) render() }
function updateHistoryFilters() {
  if (!state || !month.value || !month.validity.valid) return
  const {entries,categories,cards} = state.data
  renderMonthlyEntries(monthlyOccurrences(entries,month.value),categories,cards)
}
byId('history-group').onchange = updateHistoryFilters
byId('history-category').onchange = updateHistoryFilters
resetEntry()
const authForm = byId('auth')
authForm.onsubmit = event => {
  event.preventDefault()
  run(async ()=>{
    await api(event.submitter?.value || 'login','POST',Object.fromEntries(new FormData(authForm)))
    authForm.reset()
    await openWorkspace()
  }).then(refreshVisibleRegistrations)
}
byId('logout').onclick = ()=>run(async ()=>{await api('logout','POST'); showAccess()})
entry.onsubmit = event => {
  event.preventDefault()
  run(async ()=>{
    syncEntry()
    const {paidAtEntry,...values} = Object.fromEntries(new FormData(entry))
    let categories = state.data.categories
    if (values.category === 'quick-default') {
      const existingCategory = categories.find(category => sameCategory(category.name,pendingCategory))
      const category = existingCategory || {id:crypto.randomUUID(),name:pendingCategory}
      if (!existingCategory) categories = [...categories,category]
      values.category = category.id
    }
    const previous = state.data.entries.find(e=>e.id===values.id)
    const parts = ['Receita','Despesa'].includes(values.kind) ? 1 : Number(values.parts)
    const candidate = {...values,id:values.id || crypto.randomUUID(),name:values.name.trim(),parts,
      amount:cents(values.amount),card:values.kind==='Cartão'?values.card:'',
      paid:previous ? previous.paid.filter(p=>p<parts) : paidAtEntry === 'on' ? [0] : []}
    if (previous?.excluded) candidate.excluded = previous.excluded.filter(part => part < parts)
    if (previous?.paid.length && ['kind','date','parts','amount','card'].some(key=>previous[key]!==candidate[key]))
      throw new Error('Reabra as parcelas baixadas antes de alterar tipo, vencimento, valor, cartão ou quantidade.')
    await save({...state.data,categories,entries:previous ? state.data.entries.map(e=>e.id===candidate.id?candidate:e) : [...state.data.entries,candidate]})
    resetEntry()
    byId('entry-panel').open = false
    status.dataset.success = ''
    status.textContent = 'Lançamento salvo com sucesso.'
    status.scrollIntoView({block:'nearest'})
  })
}
byId('close-category').onclick = () => categoryDialog.close()
categoryDialog.addEventListener('close', () => {
  if (state) byId('add-category')?.focus()
})

const iconOptions = byId('category-icon-options')
for (const [name,label] of Object.entries(categoryIcons)) {
  const option = document.createElement('label')
  const radio = document.createElement('input')
  radio.type = 'radio'
  radio.name = 'categoryIcon'
  radio.value = name
  radio.defaultChecked = name === 'tag'
  const choice = document.createElement('span')
  choice.append(icon(name), label)
  option.append(radio, choice)
  iconOptions.append(option)
}

function loadCategoryForm(category) {
  categoryForm.reset()
  categoryForm.elements.id.value = category?.id ?? ''
  categoryForm.elements.name.value = category?.name ?? ''
  const preset = category && tilePresets.find(([label]) => sameCategory(label,category.name))
  categoryForm.elements.categoryIcon.value = category?.icon ?? preset?.[1] ?? 'tag'
  byId('category-heading').textContent = category ? 'Editar categoria' : 'Nova categoria'
  byId('delete-category').hidden = !category
}

categoryToEdit.onchange = () => {
  categoryStatus.textContent = ''
  loadCategoryForm(state.data.categories.find(category => category.id === categoryToEdit.value))
}

byId('delete-category').onclick = () => run(async () => {
  const id = categoryForm.elements.id.value
  const category = state.data.categories.find(item => item.id === id)
  if (!category) return
  if (state.data.entries.some(item => item.category === id)) throw new Error('Há lançamentos vinculados a esta categoria.')
  if (!confirm('Excluir a categoria ' + category.name + '?')) return
  await save({...state.data,categories:state.data.categories.filter(item => item.id !== id)})
  categoryDialog.close()
})

categoryForm.onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const {id,name,categoryIcon} = Object.fromEntries(new FormData(categoryForm))
    const category = {id:id || crypto.randomUUID(),name:name.trim(),icon:categoryIcon}
    const items = state.data.categories
    await save({...state.data,categories:id ? items.map(item => item.id === id ? category : item) : [...items,category]})
    categoryDialog.close()
    status.dataset.success = ''
    status.textContent = 'Categoria salva com sucesso.'
  })
}

const cardForm = byId('card')
cardForm.onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const {id,name,limit} = Object.fromEntries(new FormData(cardForm))
    const card = {id:id || crypto.randomUUID(),name:name.trim(),limit:cents(limit)}
    const cards = state.data.cards
    await save({...state.data,cards:id ? cards.map(item => item.id === id ? card : item) : [...cards,card]})
    cardForm.reset()
    cardForm.elements.id.value = ''
  })
}
byId('backup').onclick = ()=>{
  const url = URL.createObjectURL(new Blob([JSON.stringify({app:'Casa360',version:1,data:state.data},null,2)],{type:'application/json'}))
  const link = document.createElement('a')
  link.href=url
  link.download='Casa360-'+today()+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
byId('restore').onchange = event => {
  const file = event.target.files[0]
  event.target.value=''
  if (!file) return
  run(async ()=>{
    if (file.size>750000) throw new Error('Arquivo muito grande.')
    let backup
    try {backup=JSON.parse(await file.text())} catch {throw new Error('Arquivo JSON inválido.')}
    if (backup?.app!=='Casa360' || backup.version!==1 || !validate(backup.data))
      throw new Error('Backup incompatível com esta versão do Casa360.')
    if (confirm('Substituir todos os dados financeiros desta conta pelo backup?')) await save(backup.data)
  })
}
let recoveryToken = new URLSearchParams(window.location.hash.slice(1)).get('redefinir')
const recoveryForm = byId('request-reset')
const resetForm = byId('reset-password')

function accessMode(mode) {
  authForm.hidden = mode !== 'login'
  recoveryForm.hidden = mode !== 'request'
  resetForm.hidden = mode !== 'reset'
  byId('access-status').textContent = ''
}

byId('forgot-password').onclick = () => {
  recoveryForm.elements.email.value = authForm.elements.email.value
  accessMode('request')
  recoveryForm.elements.email.focus()
}
document.querySelectorAll('[data-back-to-login]').forEach(button => {
  button.onclick = () => {
    recoveryToken = null
    resetForm.reset()
    accessMode('login')
    authForm.elements.email.focus()
  }
})
recoveryForm.onsubmit = event => {
  event.preventDefault()
  run(async () => {
    await api('forgot-password','POST',{email:recoveryForm.elements.email.value})
    byId('access-status').textContent = 'Se o endereço estiver cadastrado, você receberá um link por e-mail.'
  })
}
resetForm.onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const {password,confirmation} = Object.fromEntries(new FormData(resetForm))
    if (password !== confirmation) throw new Error('As senhas precisam ser iguais.')
    await api('reset-password','POST',{token:recoveryToken,password})
    recoveryToken = null
    resetForm.reset()
    accessMode('login')
    byId('access-status').textContent = 'Senha atualizada. Entre com a nova senha.'
    authForm.elements.email.focus()
  })
}

if (recoveryToken !== null) {
  window.history.replaceState(null,'',window.location.pathname + window.location.search)
  showAccess()
  if (/^[a-f0-9]{64}$/.test(recoveryToken)) {
    accessMode('reset')
    resetForm.elements.password.focus()
  } else {
    recoveryToken = null
    accessMode('request')
    byId('access-status').textContent = 'Link inválido. Solicite um novo.'
  }
} else {
  run(async ()=>{
    try { await openWorkspace() } catch (error) {
      showAccess()
      if (error.status!==401) throw error
    }
  }).then(refreshVisibleRegistrations)
}

month.addEventListener('change', () => {
  if (month.validity.valid && month.value) byId('report-month').value = month.value
})

const reportScope = byId('report-scope')
function syncReportScope() {
  const loanMode = reportScope.value === 'loan'
  for (const field of ['report-month','report-category','report-details','report-projection']) {
    const input = byId(field)
    input.disabled = loanMode
    input.closest('label').hidden = loanMode
  }
  byId('report-loan').disabled = !loanMode
  byId('report-loan').required = loanMode
  byId('report-loan-label').hidden = !loanMode
}
reportScope.addEventListener('change',syncReportScope)
syncReportScope()

const reportDialog = byId('report-dialog')
const reportDownload = byId('download-report')
const reportStatus = byId('report-status')
let reportUrl

reportDialog.addEventListener('close', () => {
  if (reportUrl) URL.revokeObjectURL(reportUrl)
  reportUrl = undefined
  reportDownload.removeAttribute('href')
})

byId('report-close').onclick = () => reportDialog.close()
byId('report-home').onclick = () => {
  reportDialog.close()
  showView('home')
  byId('views').querySelector('[data-view-link="home"]').focus()
}

byId('report-options').addEventListener('submit', event => {
  event.preventDefault()
  const details = byId('report-details')
  if (reportScope.value !== 'loan' && !details.checked && !byId('report-projection').checked) {
    details.setCustomValidity('Selecione lançamentos, projeção ou ambos.')
    details.reportValidity()
    details.setCustomValidity('')
    return
  }

  const form = event.currentTarget
  const url = new URL(form.getAttribute('action'),window.location.origin)
  url.search = new URLSearchParams(new FormData(form)).toString()
  run(async () => {
    const button = byId('generate-report')
    button.disabled = true
    reportStatus.hidden = false
    reportStatus.textContent = 'Gerando PDF…'
    try {
      const response = await fetch(url)
      if (response.status === 401) throw Object.assign(new Error('Sua sessão expirou. Entre novamente.'),{status:401})
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new Error(error.error || 'Não foi possível gerar o relatório.')
      }
      if (!response.headers.get('Content-Type')?.startsWith('application/pdf'))
        throw new Error('O relatório recebido não está no formato PDF.')
      const pdf = await response.blob()
      const name = response.headers.get('Content-Disposition')?.match(/filename="(Casa360-[a-z0-9-]+\.pdf)"/i)?.[1]
      reportUrl = URL.createObjectURL(pdf)
      reportDownload.href = reportUrl
      reportDownload.download = name ?? 'Casa360.pdf'
      reportStatus.hidden = true
      reportDialog.showModal()
      reportDownload.focus()
    } catch (error) {
      reportStatus.textContent = error.message
      if (error.status === 401) throw error
    } finally {
      button.disabled = false
    }
  })
})
