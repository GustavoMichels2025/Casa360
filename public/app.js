import {addMonths, kinds, occurrences, today, validate} from './model.js'

const byId = id => document.getElementById(id)
const entry = byId('entry')
const month = byId('month')
const status = byId('status')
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
  try { await task() } catch (error) {
    if (error.status === 401 && state) showAccess()
    status.textContent = error.message
  } finally { busy = false }
}

function showAccess() {
  state = undefined
  byId('workspace').hidden = true
  byId('logout').hidden = true
  byId('identity').textContent = ''
  byId('access').hidden = false
}

async function openWorkspace() {
  state = await api('ledger')
  byId('identity').textContent = state.email
  byId('access').hidden = true
  byId('workspace').hidden = false
  byId('logout').hidden = false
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
  byId('partsLabel').hidden = kind === 'Receita' || kind === 'Despesa'
  byId('amountLabel').firstChild.textContent = kind === 'Recorrente' ? 'Valor mensal (R$)' : 'Valor total (R$)'
}

function resetEntry() {
  entry.reset()
  entry.elements.id.value = ''
  entry.elements.date.value = today()
  syncEntry()
}

function edit(item) {
  for (const key of ['id','name','kind','date','parts','card','category']) entry.elements[key].value = item[key]
  entry.elements.amount.value = (item.amount / 100).toFixed(2)
  syncEntry()
  entry.closest('details').open = true
  entry.elements.name.focus()
}

const total = rows => rows.reduce((s,r) => r.entry.kind === 'Receita' ?
  {...s, income:s.income + r.amount} : {...s, expenses:s.expenses + r.amount}, {income:0,expenses:0})

function render() {
  const {entries,cards,categories} = state.data
  selectOptions(entry.elements.card,cards,'Selecione')
  selectOptions(entry.elements.category,categories,'Sem categoria')
  const start = month.value + '-01'
  const end = addMonths(start,1)
  const rows = occurrences(entries,start,end).filter(row => row.date < end)
  const {income,expenses} = total(rows)
  byId('summary').replaceChildren(...[
    ['Receitas do mês',income,'income'],['Despesas do mês',expenses,'expense'],['Resultado previsto',income-expenses,'chart'],
    ['Resultado realizado',rows.filter(r=>r.paid).reduce((sum,r)=>sum+(r.entry.kind==='Receita'?r.amount:-r.amount),0),'check']
  ].map(([label,amount,name]) => {
    const metric = document.createElement('div')
    metric.className = 'metric'
    const value = document.createElement('strong')
    value.textContent = brl(amount)
    const title = document.createElement('span')
    title.className = 'icon-label'
    title.append(icon(name), label)
    metric.append(title, value)
    return metric
  }))
  const table = byId('entries')
  table.replaceChildren()
  if (!rows.length) appendRow(table,'','Nenhum lançamento neste mês.','','','')
  for (const {entry:item,part,date,amount,paid} of rows) {
    const toggle = action(paid?'Reabrir':'Dar baixa',async () => {
      const data = structuredClone(state.data)
      const target = data.entries.find(e=>e.id===item.id)
      target.paid = paid ? target.paid.filter(p=>p!==part) : [...target.paid,part]
      await save(data)
    })
    const subtitle = [item.kind, categories.find(c=>c.id===item.category)?.name,
      cards.find(c=>c.id===item.card)?.name, item.parts>1 ? (part+1)+'/'+item.parts : ''].filter(Boolean).join(' · ')
    appendRow(table,dateBR(date),item.name+' · '+subtitle,brl(amount),paid?'Realizado':'Pendente',[toggle,action('Editar',()=>edit(item))])
  }
  const forecast = byId('forecast')
  forecast.replaceChildren()
  const projection = occurrences(entries,start,addMonths(start,12))
  let cumulative = 0
  for (let i=0;i<12;i+=1) {
    const key = addMonths(start,i).slice(0,7)
    const {income,expenses} = total(projection.filter(r=>r.date.startsWith(key)))
    cumulative += income-expenses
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
  renderSettings('card',cards,item => {
    const used = entries.filter(e=>e.card===item.id).reduce((sum,e)=>{
      const open = occurrences([e],'2000-01-01','2130-01-01').filter(r=>!r.paid)
      return sum+open.reduce((value,r)=>value+r.amount,0)
    },0)
    return ' · limite '+brl(item.limit)+' · em aberto '+brl(used)+' · disponível '+brl(item.limit-used)
  })
  renderSettings('category',categories,()=> '')
}

function renderSettings(type, items, label) {
  const field = byId(type)
  const list = byId(type === 'card' ? 'cards' : 'categories')
  list.replaceChildren(...items.map(item=>{
    const li = document.createElement('li')
    li.append(item.name+label(item),action('Editar',()=>{
      field.elements.id.value=item.id
      field.elements.name.value=item.name
      if (type==='card') field.elements.limit.value=(item.limit/100).toFixed(2)
      field.elements.name.focus()
    }),action('Excluir',async ()=>{
      if (state.data.entries.some(e=>e[type]===item.id)) throw new Error('Há lançamentos vinculados a este cadastro.')
      if (confirm('Excluir '+item.name+'?')) await save({...state.data,[list.id]:items.filter(e=>e.id!==item.id)})
    }))
    return li
  }))
}

entry.elements.kind.replaceChildren(...kinds.map(kind=>new Option(kind,kind)))
entry.elements.kind.onchange = syncEntry
byId('cancel').onclick = resetEntry
month.value = today().slice(0,7)
month.onchange = () => { if (month.validity.valid && month.value) render() }
resetEntry()
byId('auth').onsubmit = event => {
  event.preventDefault()
  const form = event.currentTarget
  run(async ()=>{
    await api(event.submitter?.value || 'login','POST',Object.fromEntries(new FormData(form)))
    form.reset()
    await openWorkspace()
  })
}
byId('logout').onclick = ()=>run(async ()=>{await api('logout','POST'); showAccess()})
entry.onsubmit = event => {
  event.preventDefault()
  run(async ()=>{
    const values = Object.fromEntries(new FormData(entry))
    const previous = state.data.entries.find(e=>e.id===values.id)
    const parts = ['Receita','Despesa'].includes(values.kind) ? 1 : Number(values.parts)
    const candidate = {...values,id:values.id || crypto.randomUUID(),name:values.name.trim(),parts,
      amount:cents(values.amount),card:values.kind==='Cartão'?values.card:'',
      paid:previous?.paid.filter(p=>p<parts) || []}
    if (previous?.paid.length && ['kind','date','parts','amount','card'].some(key=>previous[key]!==candidate[key]))
      throw new Error('Reabra as parcelas baixadas antes de alterar tipo, vencimento, valor, cartão ou quantidade.')
    await save({...state.data,entries:previous ? state.data.entries.map(e=>e.id===candidate.id?candidate:e) : [...state.data.entries,candidate]})
    resetEntry()
  })
}
for (const [type,key] of [['category','categories'],['card','cards']]) {
  const form = byId(type)
  form.onsubmit = event => {
    event.preventDefault()
    run(async ()=>{
      const {id,name,limit} = Object.fromEntries(new FormData(form))
      const item = {id:id || crypto.randomUUID(),name:name.trim(),...(type==='card'?{limit:cents(limit)}:{})}
      const items = state.data[key]
      await save({...state.data,[key]:id ? items.map(e=>e.id===id?item:e) : [...items,item]})
      form.reset()
      form.elements.id.value=''
    })
  }
}
byId('print').onclick = ()=>window.print()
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
run(async ()=>{
  try { await openWorkspace() } catch (error) {
    showAccess()
    if (error.status!==401) throw error
  }
})
