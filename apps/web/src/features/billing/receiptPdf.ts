import type { Account } from '@flowpilot/shared/accounts'
import type { Receipt } from '@flowpilot/shared/billing'

const ascii = (value: string) => value.replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim()
const pdfText = (value: string) => '(' + ascii(value).replace(/([\\()])/g, '\\$1') + ')'

const formatStamp = (value: string) => new Date(value).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
}) + ' UTC'

const formatDay = (value: string) => new Date(value).toLocaleDateString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC',
})

export function buildReceiptPdf(row: Receipt, account?: Pick<Account, 'email' | 'name'>): Uint8Array {
  const status = row.status === 'paid' ? 'PAID' : 'REFUNDED'
  const amount = 'INR ' + (row.amount / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })
  const billedTo = account?.name ? `${account.name} (${account.email})` : account?.email
  const rows: Array<[string, string]> = [
    ...(billedTo ? [['Billed to', billedTo] as [string, string]] : []),
    ['Status', row.status === 'paid' ? 'Paid' : 'Refunded'],
    ['Payment date', formatStamp(row.paidAt)],
    ['Access valid until', row.endsAt ? formatDay(row.endsAt) : 'See membership'],
    ['Order ID', row.orderId],
    ['Payment ID', row.paymentId ?? 'Unavailable'],
    ['Billing mode', row.provider === 'demo' ? 'Local demo (no real charge)' : 'Razorpay Test Mode'],
  ]

  const ops: string[] = [
    // Header banner (#11634f)
    '0.067 0.388 0.310 rg 48 712 499 82 re f',
    'BT /F2 22 Tf 1 1 1 rg 72 758 Td ' + pdfText('FlowPilot') + ' Tj ET',
    'BT /F1 10 Tf 0.84 0.94 0.90 rg 72 736 Td ' + pdfText('PAYMENT RECEIPT') + ' Tj ET',
    // Status badge on header right
    row.status === 'paid' ? '0.914 0.953 0.914 rg' : '0.984 0.918 0.898 rg',
    '454 742 73 24 re f',
    row.status === 'paid' ? 'BT /F2 10 Tf 0.067 0.388 0.310 rg' : 'BT /F2 10 Tf 0.722 0.251 0.137 rg',
    '474 750 Td ' + pdfText(status) + ' Tj ET',

    // Summary box (#f4f5ee fill, #dfe4db border)
    '0.957 0.961 0.933 rg 0.875 0.894 0.859 RG 1 w 48 612 499 82 re B',
    'BT /F2 9 Tf 0.325 0.404 0.376 rg 72 668 Td ' + pdfText(row.status === 'paid' ? 'AMOUNT PAID' : 'AMOUNT REFUNDED') + ' Tj ET',
    'BT /F2 24 Tf 0.094 0.176 0.153 rg 72 634 Td ' + pdfText(amount) + ' Tj ET',
    'BT /F2 9 Tf 0.325 0.404 0.376 rg 340 668 Td ' + pdfText('PLAN') + ' Tj ET',
    'BT /F2 16 Tf 0.067 0.388 0.310 rg 340 638 Td ' + pdfText(row.plan + ' (Monthly)') + ' Tj ET',
  ]

  const rowHeight = 38
  const cardTop = 590
  const cardHeight = 62 + rows.length * rowHeight
  const cardBottom = cardTop - cardHeight

  ops.push(`1 1 1 rg 0.875 0.894 0.859 RG 1 w 48 ${cardBottom} 499 ${cardHeight} re B`)
  ops.push(`BT /F2 10 Tf 0.067 0.388 0.310 rg 72 ${cardTop - 28} Td ` + pdfText('TRANSACTION DETAILS') + ' Tj ET')
  ops.push(`0.875 0.894 0.859 RG 1 w 72 ${cardTop - 42} m 523 ${cardTop - 42} l S`)

  rows.forEach(([label, value], index) => {
    const y = cardTop - 72 - index * rowHeight
    ops.push(`BT /F1 10.5 Tf 0.325 0.404 0.376 rg 72 ${y} Td ` + pdfText(label) + ' Tj ET')
    ops.push(`BT /F2 10.5 Tf 0.094 0.176 0.153 rg 225 ${y} Td ` + pdfText(value) + ' Tj ET')
    if (index < rows.length - 1) {
      ops.push(`0.92 0.93 0.90 RG 0.6 w 72 ${y - 14} m 523 ${y - 14} l S`)
    }
  })

  const footY = cardBottom - 28
  ops.push(`BT /F1 9.5 Tf 0.325 0.404 0.376 rg 48 ${footY} Td ` + pdfText('Test mode receipt - no real money was charged.') + ' Tj ET')
  ops.push(`BT /F1 9.5 Tf 0.325 0.404 0.376 rg 48 ${footY - 16} Td ` + pdfText('FlowPilot · Automated Website Audits') + ' Tj ET')

  const stream = ops.join('\n')
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
  ]

  const encoder = new TextEncoder()
  const parts: Uint8Array[] = [encoder.encode('%PDF-1.4\n')]
  const offsets: number[] = [0]
  let pos = parts[0].length

  for (const obj of objects) {
    offsets.push(pos)
    const chunk = encoder.encode(obj)
    parts.push(chunk)
    pos += chunk.length
  }

  const xrefStart = pos
  const xrefLines = [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.slice(1).map(off => String(off).padStart(10, '0') + ' 00000 n \n'),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
  ]
  parts.push(encoder.encode(xrefLines.join('')))

  const total = parts.reduce((sum, chunk) => sum + chunk.length, 0)
  const pdf = new Uint8Array(total)
  let offset = 0
  for (const chunk of parts) {
    pdf.set(chunk, offset)
    offset += chunk.length
  }
  return pdf
}
