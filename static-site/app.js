const fileInput = document.querySelector('#file-input')
const fileList = document.querySelector('#file-list')
const processButton = document.querySelector('#process-button')
const downloadButton = document.querySelector('#download-button')
const previewBody = document.querySelector('#preview-body')
const recordCount = document.querySelector('#record-count')

let currentFile = null
let currentRows = []

const formatCurrency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

const brValue = (value) => Number(String(value).replace(/\s/g, '').replace(/\./g, '').replace(',', '.'))

const isoDate = (value) => {
  const match = String(value).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return match ? `${match[3]}-${match[2]}-${match[1]}` : ''
}

const deterministicId = (row) => `${row.origem}-${row.data}-${row.descricao}-${row.valor.toFixed(2)}`

async function decodeFile(file) {
  const bytes = await file.arrayBuffer()
  const start = new Uint8Array(bytes)
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  return new TextDecoder('utf-8').decode(bytes)
}

async function extractPdfText(file) {
  const pdfjs = await import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs'
  const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
  const pages = []

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    const content = await page.getTextContent()
    pages.push(content.items.map((item) => item.str).join(' '))
  }
  return pages.join('\n')
}

function parseExtrato(text, fileName) {
  const parsed = Papa.parse(text, { header: true, skipEmptyLines: true })
  if (!parsed.data.length) return []
  const headers = Object.keys(parsed.data[0])
  const dateKey = headers.find((key) => /data/i.test(key))
  const valueKey = headers.find((key) => /valor/i.test(key))
  if (!dateKey || !valueKey) return []
  const descriptionKeys = headers.filter((key) => /lan.?amento|descri|detalhes/i.test(key))

  return parsed.data.flatMap((record) => {
    const data = isoDate(record[dateKey])
    const valor = brValue(record[valueKey])
    if (!data || !Number.isFinite(valor) || valor === 0) return []
    const descricao = descriptionKeys.map((key) => record[key]?.trim()).filter(Boolean).join(' - ') || 'Movimentação'
    const row = { id: '', data, descricao, tipo: valor > 0 ? 'entrada' : 'saida', origem: 'Extrato', valor, arquivo: fileName }
    row.id = deterministicId(row)
    return [row]
  })
}

function parseFatura(text, fileName) {
  const rows = []
  text.split(/\r?\n/).forEach((line) => {
    const match = line.match(/^(\d{2}\/\d{2})\s+(.+?)\s+(?:[A-Z]{2}\s+)?R\$\s*(-?[\d.,]+)\s*$/)
    if (!match) return
    const [, ddmm, description, rawValue] = match
    const [day, month] = ddmm.split('/').map(Number)
    const value = brValue(rawValue)
    if (!Number.isFinite(value) || value === 0) return

    const isPayment = /PGTO|PAGTO|PAGAMENTO|PAYMENT/i.test(description)
    const convertedValue = isPayment ? Math.abs(value) : -Math.abs(value)
    const row = {
      id: '',
      data: `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      descricao: description.trim(),
      tipo: convertedValue > 0 ? 'entrada' : 'saida',
      origem: 'Fatura',
      valor: convertedValue,
      arquivo: fileName,
    }
    row.id = deterministicId(row)
    rows.push(row)
  })
  return rows
}

function renderFile(file) {
  fileList.replaceChildren()
  if (!file) {
    processButton.disabled = true
    return
  }
  const card = document.createElement('div')
  card.className = 'file-card'
  card.innerHTML = `
    <div class="file-name" title="${file.name}">${file.name}</div>
    <div class="file-status" id="file-status"></div>
    <select id="report-type" aria-label="Tipo do relatório">
      <option value="fatura">Fatura de cartão</option>
      <option value="extrato">Extrato bancário</option>
    </select>`
  fileList.append(card)
  processButton.disabled = false
}

fileInput.addEventListener('change', () => {
  const files = [...fileInput.files]
  currentFile = files[0] ?? null
  currentRows = []
  renderFile(currentFile)
  renderRows([])
})

processButton.addEventListener('click', async () => {
  if (!currentFile) return
  const status = document.querySelector('#file-status')
  const reportType = document.querySelector('#report-type').value
  status.textContent = 'Processando...'

  try {
    let text
    if (currentFile.name.toLowerCase().endsWith('.pdf')) text = await extractPdfText(currentFile)
    else text = await decodeFile(currentFile)

    currentRows = reportType === 'extrato'
      ? parseExtrato(text, currentFile.name)
      : parseFatura(text, currentFile.name)
    status.textContent = `${currentRows.length} registros`
    renderRows(currentRows)
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Erro ao processar'
  }
})

function renderRows(rows) {
  recordCount.textContent = `${rows.length} registros`
  downloadButton.disabled = rows.length === 0
  if (!rows.length) {
    previewBody.innerHTML = '<tr><td colspan="5" class="empty">Adicione e processe um arquivo para visualizar a prévia.</td></tr>'
    return
  }

  previewBody.innerHTML = rows.map((row) => `
    <tr>
      <td>${row.data}</td>
      <td class="description" title="${row.descricao}">${row.descricao}</td>
      <td>${row.origem}</td>
      <td><span class="type ${row.tipo}">${row.tipo}</span></td>
      <td class="value ${row.tipo}">${formatCurrency.format(row.valor)}</td>
    </tr>`).join('')
}

downloadButton.addEventListener('click', () => {
  if (!currentRows.length) return
  const csvRows = currentRows.map((row) => ({
    ID: row.id,
    Data: row.data,
    Descricao: row.descricao,
    Tipo: row.tipo,
    Origem: row.origem,
    Valor: row.valor.toFixed(2).replace('.', ','),
    Arquivo: row.arquivo,
  }))
  const csv = Papa.unparse(csvRows, { delimiter: ';' })
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'planilha-google-sheets.csv'
  anchor.click()
  URL.revokeObjectURL(url)
})
