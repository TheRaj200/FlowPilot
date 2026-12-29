import { afterEach, describe, expect, it, vi } from 'vitest'
import { openCheckout } from './razorpay.ts'

const details = { plan: 'Pro', keyId: 'rzp_test_fixture', subscriptionId: 'sub_test' } as const
const proof = { razorpay_payment_id: 'pay_test', razorpay_subscription_id: 'sub_test', razorpay_signature: 'a'.repeat(64) }
const open = () => openCheckout(details, 'user@example.org')
type Options = ConstructorParameters<NonNullable<Window['Razorpay']>>[0]

function install(play: (options: Options, fail: () => void) => void) {
  class TestCheckout {
    options: Options
    constructor(options: Options) { this.options = options }
    fail = vi.fn() as () => void
    on(event: string, handler: () => void) {
      expect(event).toBe('payment.failed')
      this.fail = handler
    }
    open() { play(this.options, this.fail) }
  }
  vi.stubGlobal('window', { Razorpay: TestCheckout })
}

afterEach(() => { vi.unstubAllGlobals() })

describe('checkout modal', () => {
  it('distinguishes closing the modal from a failed payment', async () => {
    install(options => options.modal.ondismiss())
    await expect(open()).resolves.toBe('dismissed')
    install((options, fail) => {
      fail()
      options.modal.ondismiss()
    })
    await expect(open()).resolves.toBe('failed')
  })

  it('accepts a successful retry in the same modal and drops unrelated fields', async () => {
    install((options, fail) => {
      fail()
      options.handler({ ...proof, internal: 'ignored' })
      options.modal.ondismiss()
    })
    await expect(open()).resolves.toEqual(proof)
  })

  it('rejects a proof for another subscription', async () => {
    install(options => options.handler({ ...proof, razorpay_subscription_id: 'sub_other' }))
    await expect(open()).rejects.toThrow('Could not read')
  })

  it('refuses a live key before loading the SDK', async () => {
    await expect(openCheckout({ ...details, keyId: 'rzp_live_fixture' }, 'user@example.org')).rejects.toThrow('Test checkout')
  })
})
