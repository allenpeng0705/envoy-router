// Test processes only. Deny outbound Node TCP connections outside loopback.
import { Socket } from 'node:net'
const connect = Socket.prototype.connect
Socket.prototype.connect = function (this: Socket, ...args: any[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof first === 'object' ? first.host : args[1]
  if (host !== '127.0.0.1' && host !== '::1') throw Error('offline only')
  return Reflect.apply(connect, this, args)
} as typeof connect
