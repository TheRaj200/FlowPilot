import { User, Session } from '@flowpilot/database/accounts'
import { connectDatabase, disconnectDatabase } from '@flowpilot/database/connection'
import { email } from '@flowpilot/shared/accounts'

const address = email.safeParse(process.argv[2])
const uri = process.env.MONGODB_URI
if (!address.success || !uri) throw new Error('Provide an existing email and set MONGODB_URI.')

try {
  await connectDatabase(uri)
  const user = await User.findOneAndUpdate({
    email: address.data, role: 'user', disabledAt: null,
  }, { $set: { role: 'admin' }, $inc: { authVersion: 1 }, $unset: { resetHash: 1, resetExpiresAt: 1 } })
  if (!user) throw new Error('No active standard account found.')
  await Session.deleteMany({ userId: user.id, authVersion: { $lte: user.authVersion } })
  console.log('Role updated. Sign in again to access the admin panel.')
} finally {
  await disconnectDatabase()
}
