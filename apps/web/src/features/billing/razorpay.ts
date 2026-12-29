import { confirmation, type Checkout } from '@flowpilot/shared/billing'

type Razorpay = new (options: {
  key: string
  subscription_id: string
  name: string
  description: string
  prefill: { email: string }
  handler: (response: unknown) => void
  modal: { ondismiss: () => void }
  theme: { color: string }
}) => { open: () => void; on: (name: 'payment.failed', callback: () => void) => void }

declare global {
  interface Window { Razorpay?: Razorpay }
}

async function loadCheckout() {
  if (!window.Razorpay) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      const fail = () => {
        script.remove()
        clearTimeout(timer)
        reject(new Error('Razorpay could not load. Check your connection and retry checkout.'))
      }
      const timer = setTimeout(fail, 15000)
      script.src = 'https://checkout.razorpay.com/v1/checkout.js'
      script.onload = () => { clearTimeout(timer); resolve() }
      script.onerror = fail
      document.head.appendChild(script)
    })
  }
  if (!window.Razorpay) throw new Error('Razorpay checkout is unavailable.')
  return window.Razorpay
}

export async function openCheckout(details: Checkout, email: string) {
  const key = details.keyId
  if (!key?.startsWith('rzp_test_')) throw new Error('Test checkout is unavailable.')
  const Razorpay = await loadCheckout()
  return new Promise<ReturnType<typeof confirmation.parse> | 'dismissed' | 'failed'>((resolve, reject) => {
    let failed = false
    const checkout = new Razorpay({
      key, subscription_id: details.subscriptionId, name: 'FlowPilot',
      description: details.plan + ' monthly subscription', prefill: { email },
      handler: value => {
        const result = confirmation.strip().safeParse(value)
        if (result.success && result.data.razorpay_subscription_id === details.subscriptionId) resolve(result.data)
        else reject(new Error('Could not read the payment confirmation. Refresh the status.'))
      },
      modal: { ondismiss: () => resolve(failed ? 'failed' : 'dismissed') },
      theme: { color: '#11634f' },
    })
    // The same modal can retry after a failed attempt. A later success takes precedence.
    checkout.on('payment.failed', () => { failed = true })
    checkout.open()
  })
}
