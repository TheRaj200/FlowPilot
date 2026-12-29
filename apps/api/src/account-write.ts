import { randomUUID } from 'node:crypto'
import { User } from '@flowpilot/database/accounts'

export class BusyAccount extends Error {}

// Serialize plan transitions with quota-sensitive writes on standalone MongoDB.
// The lease expires if the process exits before releasing it.
export async function withAccountWrite<T>(id: string, action: (user: InstanceType<typeof User>) => Promise<T>) {
  const writeLease = randomUUID()
  const user = await User.findOneAndUpdate({
    _id: id, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: new Date() } }],
  }, { $set: { writeLease, leaseUntil: new Date(Date.now() + 60_000) } },
  { returnDocument: 'after', timestamps: false })
  if (!user) throw new BusyAccount()
  try {
    return await action(user)
  } finally {
    await User.updateOne({ _id: id, writeLease }, { $unset: { writeLease: 1, leaseUntil: 1 } }, { timestamps: false })
  }
}
