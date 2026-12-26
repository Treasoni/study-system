import { startApp } from '../../apps/server/app.ts'

// Run the actual service outside the test process so a crash bypasses all close hooks.
const app = await startApp({ dataDir: process.argv[2], stepMs: 1000, port: 0 })
process.once('disconnect', () => void app.close())
process.send!({ origin: app.origin, launch: app.launch })
