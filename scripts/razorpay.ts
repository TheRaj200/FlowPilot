import { configuredGateway, razorpayClient, BillingError } from '../apps/api/src/billing/gateway.ts'
import { z } from 'zod'

if (configuredGateway(process.env, false)?.provider !== 'razorpay') {
  console.error('Set the Razorpay Test Mode key ID, key secret and a separate webhook secret in .env.')
  process.exitCode = 1
} else {
  try {
    const result = await razorpayClient(process.env)('orders?count=1&from=' + Math.floor(Date.now() / 1000))
    z.object({ items: z.array(z.unknown()) }).parse(result)
    console.log('Razorpay Test Mode Orders API authenticated. This check does not create or pay an order.')
  } catch (error) {
    console.error('Orders API check failed.', error instanceof BillingError ? error.message : 'Check the provider response.')
    process.exitCode = 1
  }
}
