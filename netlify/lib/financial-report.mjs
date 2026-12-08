import {PDFDocument, StandardFonts, rgb} from 'pdf-lib'
import {monthlyOccurrences, monthlyProjection, totals} from '../../public/model.js'

const amountFormat = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
const brl = cents => amountFormat.format(cents / 100).replace(/\u00a0/g, ' ')
const dateBR = value => value.split('-').reverse().join('/')
const dark = rgb(.09,.25,.19)
const muted = rgb(.29,.37,.33)
const rule = rgb(.81,.87,.84)
const tint = rgb(.92,.96,.93)
const white = rgb(1,1,1)
const margin = 42
const pageWidth = 595.28
const pageHeight = 841.89
const contentWidth = pageWidth - 2 * margin

export async function financialReport(data, month) {
  const pdf = await PDFDocument.create()
  pdf.setTitle('Casa360 - Relatório financeiro ' + dateBR(month))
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
    draw('Relatório financeiro  ·  ' + dateBR(month),margin,pageHeight - 62,{size:11,color:white})
    y = pageHeight - 109
  }

  function wrap(text, width, size) {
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
    return lines.length ? lines : ['']
  }

  function table(title,columns,rows) {
    const heading = () => {
      draw(title,margin,y,{size:14,font:bold})
      y -= 26
      page.drawRectangle({x:margin,y:y-7,width:contentWidth,height:20,color:tint})
      let x = margin
      for (const column of columns) {
        const position = column.right ? x + column.width - 7 : x + 7
        draw(column.label,position,y,{font:bold,size:9,alignRight:column.right})
        x += column.width
      }
      y -= 22
    }
    if (y < margin + 78) newPage()
    heading()
    for (const row of rows) {
      const lines = row.map((value,index) => wrap(value,columns[index].width - 14,9))
      const height = Math.max(...lines.map(line => line.length)) * 12 + 8
      if (y - height < margin) { newPage(); heading() }
      let x = margin
      lines.forEach((cell,index) => {
        const {right,width} = columns[index]
        const position = right ? x + width - 7 : x + 7
        cell.forEach((line,offset) => draw(line,position,y - offset*12,{size:9,alignRight:right}))
        x += width
      })
      page.drawLine({start:{x:margin,y:y-height+8},end:{x:pageWidth-margin,y:y-height+8},thickness:.5,color:rule})
      y -= height
    }
    y -= 12
  }

  newPage()
  const rows = monthlyOccurrences(data.entries,month)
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

  const categories = new Map(data.categories.map(item => [item.id,item.name]))
  const cards = new Map(data.cards.map(item => [item.id,item.name]))
  const entryRows = rows.map(({entry,date,part,amount,paid}) => [
    dateBR(date),
    [entry.name,entry.kind,categories.get(entry.category),cards.get(entry.card),
      entry.parts > 1 ? (part+1) + '/' + entry.parts : ''].filter(Boolean).join(' · '),
    brl(amount),paid ? 'Realizado' : 'Pendente'
  ])
  table('Lançamentos do mês',[
    {label:'Vencimento',width:74},{label:'Descrição',width:contentWidth - 234},
    {label:'Valor',width:93,right:true},{label:'Situação',width:67}
  ],entryRows.length ? entryRows : [['','Nenhum lançamento neste mês.','','']])

  const projected = monthlyProjection(data.entries,month).map(period => [
    dateBR(period.month),brl(period.income),brl(period.expenses),
    brl(period.income-period.expenses),brl(period.cumulative)
  ])
  table('Projeção de 12 meses',[
    {label:'Mês',width:63},
    ...['Receitas','Despesas','Resultado','Acumulado'].map(label => ({label,right:true,width:(contentWidth - 63)/4}))
  ],projected)

  const allPages = pdf.getPages()
  allPages.forEach((sheet,index) => {
    const text = (index + 1) + ' / ' + allPages.length
    sheet.drawText(text,{x:pageWidth-margin-regular.widthOfTextAtSize(text,9),y:24,size:9,font:regular,color:muted})
  })
  return pdf.save()
}
