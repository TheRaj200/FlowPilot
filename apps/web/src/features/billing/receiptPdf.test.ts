import { describe, expect, it } from 'vitest'
import { buildReceiptPdf } from './receiptPdf.ts'

describe('buildReceiptPdf', () => {
  it('builds a valid PDF 1.4 receipt containing payment and account details', () => {
    const bytes = buildReceiptPdf({
      orderId: 'order_abc123',
      paymentId: 'pay_xyz789',
      plan: 'Pro (Special)',
      amount: 49900,
      status: 'paid',
      provider: 'razorpay',
      paidAt: '2026-12-30T15:52:00.000Z',
      endsAt: '2027-01-30T00:00:00.000Z',
    }, { email: 'raj@example.com', name: 'Raj Chaurasia' })

    const text = new TextDecoder().decode(bytes)
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text.endsWith('%%EOF\n')).toBe(true)
    expect(text).toContain('xref\n0 7\n')
    expect(text).toContain('(INR 499.00)')
    expect(text).toContain('(Pro \\(Special\\) \\(Monthly\\))')
    expect(text).toContain('(Raj Chaurasia \\(raj@example.com\\))')
    expect(text).toContain('(order_abc123)')
    expect(text).toContain('(pay_xyz789)')
  })
})
