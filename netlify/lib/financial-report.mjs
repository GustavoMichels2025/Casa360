import {PDFDocument, StandardFonts, rgb} from 'pdf-lib'
import {addMonths, groupOccurrencesByCategory, occurrences, monthlyOccurrences, monthlyProjection, totals} from '../../public/model.js'

const amountFormat = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
const brl = cents => amountFormat.format(cents / 100).replace(/\u00a0/g, ' ')
const dateBR = value => value.split('-').reverse().join('/')
const monthFormat = new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'})
const monthLabel = month => {
  const label = monthFormat.format(new Date(month + '-01T00:00:00Z'))
  return label[0].toLocaleUpperCase('pt-BR') + label.slice(1)
}
const dark = rgb(.09,.25,.19)
const muted = rgb(.29,.37,.33)
const rule = rgb(.81,.87,.84)
const tint = rgb(.92,.96,.93)
const white = rgb(1,1,1)
const margin = 42
const pageWidth = 595.28
const pageHeight = 841.89
const contentWidth = pageWidth - 2 * margin

export async function financialReport(data, month, {annual = false, details = true, projection = !annual, category = '', loan = null} = {}) {
  const year = month.slice(0,4)
  const reportPeriod = loan ? 'Todas as parcelas do empréstimo' : annual && details ? year : monthLabel(month)
  const categoryNames = new Map(data.categories.map(item => [item.id,item.name]))
  const entries = category === 'uncategorized' ? data.entries.filter(entry => !categoryNames.has(entry.category)) :
    category ? data.entries.filter(entry => entry.category === category) : data.entries
  const categoryLabel = category === 'uncategorized' ? 'Sem categoria' : categoryNames.get(category)
  const pdf = await PDFDocument.create()
  pdf.setTitle('Casa360 - Relatório financeiro ' + reportPeriod)
  pdf.setCreator('Casa360')
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const supported = new Set(regular.getCharacterSet())
  const printable = value => Array.from(value.normalize('NFC').replace(/\s+/g, ' '),
    character => supported.has(character.codePointAt(0)) ? character : '?').join('')
  let page
  let y

  function draw(value, x, baseline, {size = 10, font = regular, color = dark, alignRight = false} = {}) {
    const text = printable(value)
    page.drawText(text,{x:alignRight ? x - font.widthOfTextAtSize(text,size) : x,y:baseline,size,font,color})
  }

  function newPage() {
    page = pdf.addPage([pageWidth,pageHeight])
    page.drawRectangle({x:0,y:pageHeight - 83,width:pageWidth,height:83,color:dark})
    draw('Casa360',margin,pageHeight - 39,{size:22,font:bold,color:white})
    draw('Relatório financeiro  ·  ' + reportPeriod,margin,pageHeight - 62,{size:11,color:white})
    y = pageHeight - 109
    if (loan) {
      wrap(loan.name,contentWidth,11).forEach(line => { draw(line,margin,y,{size:11,font:bold}); y -= 16 })
      y -= 8
    }
    if (categoryLabel) {
      draw('Categoria: ' + categoryLabel,margin,y,{size:11,font:bold})
      y -= 24
    }
  }

  const wrapped = new Map()
  function wrap(text, width, size) {
    const key = width + ':' + size + ':' + text
    if (wrapped.has(key)) return wrapped.get(key)
    const lines = []
    let line = ''
    for (const character of printable(text)) {
      if (line && regular.widthOfTextAtSize(line + character,size) > width) {
        const split = line.lastIndexOf(' ')
        if (split > 0) {
          lines.push(line.slice(0,split))
          line = line.slice(split+1)
        } else {
          lines.push(line)
          line = ''
        }
      }
      line += character
    }
    if (line) lines.push(line.trim())
    if (!lines.length) lines.push('')
    wrapped.set(key, lines)
    return lines
  }

  function table(title,columns,rows,context) {
    const titleLines = wrap(title,contentWidth - 24,14)
    const heading = (continued = false) => {
      if (continued && context) {
        draw(context,margin,y,{size:11,font:bold})
        y -= 17
      }
      for (const line of titleLines) {
        draw(line,margin,y,{size:14,font:bold})
        y -= 17
      }
      y -= 9
      page.drawRectangle({x:margin,y:y-7,width:contentWidth,height:20,color:tint})
      let x = margin
      for (const column of columns) {
        const position = column.right ? x + column.width - 7 : x + 7
        draw(column.label,position,y,{font:bold,size:9,alignRight:column.right})
        x += column.width
      }
      y -= 22
    }
    let continued = false
    if (y < margin + 70 + 17*titleLines.length) {
      newPage()
      continued = true
    }
    heading(continued)
    rows.forEach((row,index) => {
      const lines = row.map((value,index) => wrap(value,columns[index].width - 14,9))
      const height = Math.max(...lines.map(line => line.length)) * 12 + 8
      if (y - height < margin) { newPage(); heading(true) }
      let x = margin
      const font = context && index === rows.length - 1 ? bold : regular
      lines.forEach((cell,columnIndex) => {
        const {right,width} = columns[columnIndex]
        const position = right ? x + width - 7 : x + 7
        cell.forEach((line,offset) => draw(line,position,y - offset*12,{size:9,font,alignRight:right}))
        x += width
      })
      page.drawLine({start:{x:margin,y:y-height+8},end:{x:pageWidth-margin,y:y-height+8},thickness:.5,color:rule})
      y -= height
    })
    y -= 12
  }

  newPage()
  if (details) {
    const months = loan ? Array.from({length:loan.parts},(_,index) => addMonths(loan.date,index).slice(0,7)) : annual ? Array.from({length:12},(_,index) => year + '-' + String(index+1).padStart(2,'0')) : [month]
    const rows = loan ? occurrences([loan],loan.date,addMonths(loan.date,loan.parts-1)) : annual ? occurrences(entries,year + '-01-01',year + '-12-31') : monthlyOccurrences(entries,month)
    const monthsWithRows = new Map(months.map(key => [key,[]]))
    for (const row of rows) monthsWithRows.get(row.date.slice(0,7)).push(row)
    const {income,expenses,realized} = totals(rows)
    const metrics = [['Receitas',income],['Despesas',expenses],['Saldo previsto',income-expenses],['Resultado realizado',realized]]
    const metricWidth = contentWidth / metrics.length
    metrics.forEach(([title,value],i) => {
      const x = margin + metricWidth*i
      page.drawRectangle({x,y:y-42,width:metricWidth-7,height:50,color:tint})
      draw(title,x+7,y-8,{size:9,color:muted})
      draw(brl(value),x+7,y-28,{size:11,font:bold})
    })
    y -= 66

    const cards = new Map(data.cards.map(item => [item.id,item.name]))
    const entryColumns = [
      {label:'Vencimento',width:74},{label:'Descrição',width:contentWidth - 234},
      {label:'Valor',width:93,right:true},{label:'Situação',width:67}
    ]
    for (const [key,monthRows] of monthsWithRows) {
      const label = monthLabel(key)
      if (y < margin + (monthRows.length ? 137 : 52)) newPage()
      draw(label,margin,y,{size:18,font:bold})
      y -= 31
      if (!monthRows.length) {
        draw('Nenhum lançamento neste mês.',margin,y,{color:muted})
        y -= 34
        continue
      }

      for (const {name,rows:items} of groupOccurrencesByCategory(monthRows,data.categories)) {
        const entryRows = items.map(({entry,date,part,amount,paid}) => [
          dateBR(date),
          [entry.name,entry.kind,cards.get(entry.card),
            entry.parts > 1 ? (part+1) + '/' + entry.parts : ''].filter(Boolean).join(' · '),
          brl(amount),paid ? 'Realizado' : 'Pendente'
        ])
        const {income,expenses} = totals(items)
        const subtotal = [
          income ? 'Receitas: ' + brl(income) : '',
          expenses ? 'Despesas: ' + brl(expenses) : ''
        ].filter(Boolean).join(' · ')
        entryRows.push(['Subtotal',subtotal,'',''])
        table(name,entryColumns,entryRows,label)
      }
    }

  }

  if (projection) {
    const projected = monthlyProjection(entries,month).map(period => [
      dateBR(period.month),brl(period.income),brl(period.expenses),
      brl(period.income-period.expenses),brl(period.cumulative)
    ])
    table('Projeção de 12 meses',[
      {label:'Mês',width:63},
      ...['Receitas','Despesas','Resultado','Acumulado'].map(label => ({label,right:true,width:(contentWidth - 63)/4}))
    ],projected)
  }

  const allPages = pdf.getPages()
  allPages.forEach((sheet,index) => {
    const text = (index + 1) + ' / ' + allPages.length
    sheet.drawText(text,{x:pageWidth-margin-regular.widthOfTextAtSize(text,9),y:24,size:9,font:regular,color:muted})
  })
  return pdf.save()
}
