export type Handshake = {
  protocol: number
  mode: 'local' | 'server'
  instance: string
  authenticated: boolean
}

export type DeviceSession = {
  id: string
  device: string
  current: boolean
  createdAt: number
  expiresAt: number
}
