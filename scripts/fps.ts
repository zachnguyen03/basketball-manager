/** Usage: npm run fps [-- <seconds>] — live match at 1x under swiftshader; logs requestAnimationFrame FPS (no assert). */
import { chromium } from 'playwright'
import { createServer } from 'vite'

const secs = Number(process.argv[2] ?? 60)
const server = await createServer({ server: { port: 5198, strictPort: true }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  await page.goto('http://localhost:5198/')
  await page.waitForFunction('window.__ready === true', null, { timeout: 60000 })
  // string expression: tsx's __name helper does not exist in the page
  const r = await page.evaluate(`new Promise((done) => {
    let frames = 0, worst = 0, last = performance.now()
    const t0 = last
    const tick = (now) => {
      frames++; worst = Math.max(worst, now - last); last = now
      if (now - t0 < ${secs * 1000}) requestAnimationFrame(tick); else done({ frames, worst })
    }
    requestAnimationFrame(tick)
  })`) as { frames: number; worst: number }
  console.log(`${r.frames} frames in ${secs}s = ${(r.frames / secs).toFixed(1)} fps, worst frame ${r.worst.toFixed(0)} ms`)
} finally {
  await browser.close()
  await server.close()
}
