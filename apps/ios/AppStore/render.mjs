// Renders each <section class="shot"> of index.html to a PNG per App Store display size:
// out/6.9/<id>.png (1320 × 2868, the page's own size), out/6.5/<id>.png (1284 × 2778) and out/6.3/<id>.png (1206 × 2622);
// each <section class="shot duo"> to out/duo/<id>.png (2853 × 2007, iPhone Duo's inner display),
// and the product page's header to out/header/header.png (3840 × 1646).
// node apps/ios/AppStore/render.mjs            all of them
// node apps/ios/AppStore/render.mjs 04-search   one
import { mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

// Playwright from wherever it is installed (globally, or `npm i -g playwright`).
const { chromium } = createRequire(import.meta.url)("playwright")
const here = dirname(fileURLToPath(import.meta.url))

// The smaller screens are a little wider than the 6.9" one: scaled to its width, the shot is cut a few pixels at the bottom.
// One size App Store Connect takes per display tab. `page` is the width its sections are laid out at.
const iPhone = { shots: ".shot:not(.duo, .header)", page: 1320 }
const sizes = [
  { name: "6.9", width: 1320, height: 2868, ...iPhone },
  { name: "6.5", width: 1284, height: 2778, ...iPhone },
  { name: "6.3", width: 1206, height: 2622, ...iPhone },
  { name: "duo", width: 2853, height: 2007, shots: ".shot.duo", page: 2853 },
  { name: "header", width: 3840, height: 1646, shots: ".shot.header", page: 3840 }
]
const wanted = process.argv.slice(2)
const browser = await chromium.launch()
const render = async (size) => {
  const scale = size.width / size.page
  const page = await browser.newPage({ viewport: { width: size.page, height: 2868 }, deviceScaleFactor: scale })
  await page.goto(pathToFileURL(join(here, "index.html")).href)
  await page.evaluate(() => document.fonts.ready)
  const out = join(here, "out", size.name)
  mkdirSync(out, { recursive: true })
  for (const id of await page.$$eval(size.shots, (shots) => shots.map((shot) => shot.id))) {
    if (wanted.length > 0 && !wanted.includes(id)) continue
    const box = await page.locator(`[id="${id}"]`).boundingBox()
    await page.screenshot({
      path: join(out, `${id}.png`),
      clip: { x: box.x, y: box.y, width: size.page, height: size.height / scale },
      fullPage: true
    })
    console.log(join(out, `${id}.png`))
  }
  await page.close()
}
await Promise.all(sizes.map(render))
await browser.close()
