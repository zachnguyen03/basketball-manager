/** Usage: npm run screens -- <outDir> <spec…>; spec = lab:<clip>@<t>[:<view>[:<extra query>]] | match:<seconds>[:<camera>[:<extra query, e.g. seed=3>]] */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const PORT = 5199
const ATTEMPTS = 2
const [outDir, ...specs] = process.argv.slice(2)
if (!outDir || !specs.length) { console.error('usage: npm run screens -- <outDir> <spec…>'); process.exit(1) }
mkdirSync(outDir, { recursive: true })

function urlOf(spec: string): string {
  const [kind, rest] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)]
  const parts = rest.split(':')
  if (kind === 'lab') {
    const [clip, t] = parts[0].split('@')
    return `?lab&clip=${clip}&t=${t ?? 0}${parts[1] ? `&view=${parts[1]}` : ''}${parts[2] ? `&${parts[2]}` : ''}`
  }
  if (kind === 'match') return `?match=${parts[0]}${parts[1] ? `&cam=${parts[1]}` : ''}${parts[2] ? `&${parts[2]}` : ''}`
  throw new Error(`bad spec: ${spec}`)
}

const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const errors: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  let cur = ''
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${cur}] ${m.text()}`) })
  page.on('pageerror', (e) => errors.push(`[${cur}] ${e.message}`))
  for (const spec of specs) {
    cur = spec
    const file = join(outDir, `${spec.replace(/[^a-zA-Z0-9.]+/g, '_')}.png`)
    // swiftshader screenshots time out under load: retry the whole spec, then move on to the next one.
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        await page.goto(`http://localhost:${PORT}/${urlOf(spec)}`)
        try {
          await page.waitForFunction('window.__ready === true', null, { timeout: 20000 })
        } catch {
          errors.push(`[${spec}] timed out waiting for __ready`)
        }
        await page.screenshot({ path: file, timeout: 90000 })
        console.log(file)
        break
      } catch (e) {
        if (attempt === ATTEMPTS) errors.push(`[${spec}] screenshot failed after ${ATTEMPTS} attempts: ${(e as Error).message.split('\n')[0]}`)
        else console.warn(`[${spec}] attempt ${attempt} failed, retrying`)
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
