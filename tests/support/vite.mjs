import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import { createServer, transformWithEsbuild } from 'vite'

export const sourceRoot = fileURLToPath(new URL('../../src', import.meta.url))

export async function compileTestComponent(filename, scopeId) {
  const { descriptor } = parse(await readFile(filename, 'utf8'))
  const script = compileScript(descriptor, { id: scopeId, inlineTemplate: true })
  return (await transformWithEsbuild(script.content, `${filename}.ts`, { loader: 'ts' })).code
}

export function createTestServer({ resolve, server, ...options } = {}) {
  return createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    ...options,
    resolve: { alias: { '@': sourceRoot }, ...resolve },
    server: { middlewareMode: true, ws: false, ...server },
  })
}
