import mongoose from 'mongoose'

export async function connectDatabase(uri: string) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5_000 })
}

export function databaseReady() {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected
}

export function disconnectDatabase() {
  return mongoose.disconnect()
}
