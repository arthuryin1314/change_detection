import base from '../vite.config'
const proxy = Object.fromEntries(Object.entries(base.server.proxy).map(([path, settings]) => [
  path, path.includes('/api') ? { ...settings, target: 'http://127.0.0.1:8275' } : settings,
]))
export default { ...base, server: { ...base.server, host: '127.0.0.1', port: 5185, strictPort: true, proxy } }
