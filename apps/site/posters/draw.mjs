// Draws the demo home's made-up posters (and those of the open movies we have no poster of) to
// apps/site/public/posters/<id>.jpg, 480 × 720. The committed files are what the site serves.
// node apps/site/posters/draw.mjs            all of them
// node apps/site/posters/draw.mjs hero       one
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

// Playwright from wherever it is installed (globally, or `npm i -g playwright`). The titles use macOS's fonts.
const { chromium } = createRequire(import.meta.url)("playwright")
const out = join(dirname(fileURLToPath(import.meta.url)), "../public/posters")

/** The same "random" numbers at every run, so a poster only changes when its drawing does. */
const seeded = (seed) => () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}
const times = (count, draw) => Array.from({ length: count }, (_, index) => draw(index)).join("")

const sky = (...stops) =>
  `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">${
    stops.map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join("")
  }</linearGradient></defs><rect width="500" height="750" fill="url(#sky)"/>`

const stars = (count, below, seed, color = "#fff") => {
  const next = seeded(seed)
  return times(count, () =>
    `<circle cx="${next() * 500}" cy="${next() * below}" r="${0.5 + next() * 1.5}" fill="${color}" opacity="${
      0.3 + next() * 0.7
    }"/>`)
}

/** A ridge across the poster: its peaks, then down to the bottom edge. */
const ridge = (y, height, steps, seed, fill) => {
  const next = seeded(seed)
  const points = times(steps + 1, (index) => `L${(index * 500) / steps} ${y - next() * height} `)
  return `<path d="M0 750 ${points} L500 750Z" fill="${fill}"/>`
}

/** A swell of the sea, from its y down. */
const swell = (y, height, width, shift, fill) =>
  `<path d="M${-shift} 750 V${y} ${
    times(Math.ceil((500 + shift) / width) + 1, () => `q${width / 4} ${-height} ${width / 2} 0 t${width / 2} 0 `)
  } V750Z" fill="${fill}"/>`

const pine = (x, y, size, fill) =>
  `<path d="M${x} ${y - size}l${size * 0.22} ${size * 0.4}h${-size * 0.1}l${size * 0.2} ${size * 0.35}h${
    -size * 0.64
  }l${size * 0.2} ${-size * 0.35}h${-size * 0.1}Z" fill="${fill}"/><rect x="${x - size * 0.03}" y="${
    y - size * 0.26
  }" width="${size * 0.06}" height="${size * 0.3}" fill="${fill}"/>`

/** Someone standing, seen from behind: feet at x, y. */
const person = (x, y, size, fill) =>
  `<g fill="${fill}"><circle cx="${x}" cy="${y - size * 0.88}" r="${size * 0.12}"/><path d="M${x - size * 0.17} ${
    y - size * 0.36
  }q0-${size * 0.38} ${size * 0.17}-${size * 0.38}t${size * 0.17} ${size * 0.38}l-${size * 0.05} ${size * 0.36}h-${
    size * 0.09
  }l-${size * 0.03}-${size * 0.28}l-${size * 0.03} ${size * 0.28}h-${size * 0.09}Z"/></g>`

const gear = (x, y, radius, teeth, fill, hole) =>
  `<g transform="translate(${x} ${y})"><g fill="${fill}"><circle r="${radius}"/>${
    times(teeth, (index) =>
      `<rect x="${-radius * 0.1}" y="${-radius * 1.17}" width="${radius * 0.2}" height="${radius * 0.4}" rx="${
        radius * 0.03
      }" transform="rotate(${(index * 360) / teeth})"/>`)
  }</g><circle r="${radius * 0.72}" fill="${hole}"/>${
    times(5, (index) =>
      `<rect x="${-radius * 0.07}" y="${-radius * 0.78}" width="${radius * 0.14}" height="${
        radius * 0.78
      }" fill="${fill}" transform="rotate(${index * 72})"/>`)
  }<circle r="${radius * 0.22}" fill="${fill}"/><circle r="${radius * 0.09}" fill="${hole}"/></g>`

const title = (lines, { y, size, font, fill = "#fff", spacing = 0, weight = 700, leading = 0.98, extra = "" }) =>
  lines.map((line, index) =>
    `<text x="${250 + spacing / 2}" y="${
      y + index * size * leading
    }" text-anchor="middle" font-family="${font}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}" fill="${fill}" ${extra}>${line}</text>`
  ).join("")

const tagline = (words, y, fill, font = "Avenir Next") =>
  `<text x="251.5" y="${y}" text-anchor="middle" font-family="${font}" font-size="15" font-weight="600" letter-spacing="3" fill="${fill}">${words.toUpperCase()}</text>`

const posters = {
  "harbor-lights": () =>
    sky([0, "#0B1B3D"], [0.45, "#2B4A86"], [0.66, "#E58A5B"], [0.72, "#FFD08A"]) + stars(70, 300, 7) +
    `<defs><linearGradient id="beam"><stop offset="0" stop-color="#FFE9B0" stop-opacity=".95"/><stop offset="1" stop-color="#FFE9B0" stop-opacity="0"/></linearGradient></defs>
    <path d="M342 262 L-60 120 V330Z" fill="url(#beam)"/>
    ${swell(540, 8, 160, 30, "#274777")}${swell(580, 10, 190, 90, "#1B3560")}${swell(630, 12, 220, 20, "#122646")}
    <path d="M500 480 L430 470 L392 500 L300 515 L262 560 L236 640 L500 660Z" fill="#0A1328"/>
    <path d="M318 512 L330 292 H366 L380 505Z" fill="#F4EBDD"/><path d="M326 366 L370.500 366 L373.500 412 L323.500 412Z M321 458 L376.500 458 L379.500 500 L318.500 512Z" fill="#C8452F"/>
    <rect x="322" y="284" width="52" height="10" rx="2" fill="#0A1328"/><rect x="332" y="244" width="32" height="40" fill="#FFE7A3"/><path d="M326 246 L348 220 L370 246Z" fill="#C8452F"/><circle cx="348" cy="263" r="11" fill="#fff"/>
    <rect x="408" y="436" width="52" height="38" fill="#0A1328"/><path d="M400 438 L434 412 L468 438Z" fill="#0A1328"/><rect x="424" y="448" width="12" height="14" fill="#FFD98A"/>` +
    title(["HARBOR", "LIGHTS"], { y: 668, size: 66, font: "Didot", spacing: 8, leading: 0.86 }) +
    tagline("Every light has a keeper", 60, "#C9D7F2"),

  northbound: () =>
    sky([0, "#06231F"], [0.5, "#0F5B4B"], [0.72, "#E9D9A0"]) + stars(90, 360, 11) +
    `<g fill="none" stroke-linecap="round" opacity=".5"><path d="M-20 250 Q120 120 250 210 T520 130" stroke="#7CF0B4" stroke-width="46" opacity=".5"/><path d="M-20 300 Q140 180 270 260 T520 190" stroke="#4FD7C0" stroke-width="30" opacity=".5"/></g>
    <path d="M250 70l7 33 33 7-33 7-7 33-7-33-33-7 33-7Z" fill="#fff"/>` +
    ridge(470, 150, 7, 5, "#2C7A66") + ridge(520, 90, 9, 23, "#1B5547") + `<rect y="540" width="500" height="210" fill="#0E332B"/>
    <path d="M60 750 L242 536 H258 L440 750Z" fill="#1B2422"/>${
      times(6, (index) => {
        const at = index / 6
        const y = 548 + at * at * 200
        const width = 1.5 + at * 10
        return `<rect x="${250 - width / 2}" y="${y}" width="${width}" height="${6 + at * 26}" fill="#F3D36B"/>`
      })
    }${
      times(6, (index) =>
        pine(20 + index * 22, 570 + (index % 2) * 46 - index * 6, 120 - index * 13, "#07201B") +
        pine(480 - index * 22, 566 + (index % 2) * 46 - index * 6, 126 - index * 13, "#07201B"))
    }<g transform="translate(250 590)"><rect x="-19" y="-24" width="38" height="28" rx="6" fill="#D8573B"/><rect x="-14" y="-20" width="28" height="11" rx="2" fill="#FBE7B2"/><circle cx="-13" cy="-2" r="3" fill="#FFE27A"/><circle cx="13" cy="-2" r="3" fill="#FFE27A"/></g>` +
    title(["NORTHBOUND"], { y: 700, size: 50, font: "Futura", spacing: 2 }) +
    tagline("One road, eight miles to go", 50, "#BFE8D8"),

  "small-hours": () => {
    const next = seeded(31)
    return `<rect width="500" height="750" fill="#120F2B"/>${
      times(9, (row) =>
        times(5, (column) => {
          const lit = row === 5 && column === 3
          const dim = next()
          const x = 34 + column * 90
          const y = 34 + row * 76
          const fill = lit ? "#FFD36E" : dim > 0.86 ? "#3D3A7A" : "#1E1A42"
          return `<rect x="${x}" y="${y}" width="72" height="56" fill="${fill}"/><path d="M${
            x + 36
          } ${y}v56M${x} ${y + 28}h72" stroke="#120F2B" stroke-width="4"/>`
        }))
    }<defs><radialGradient id="glow"><stop offset="0" stop-color="#FFD36E" stop-opacity=".55"/><stop offset="1" stop-color="#FFD36E" stop-opacity="0"/></radialGradient><linearGradient id="down" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#120F2B" stop-opacity="0"/><stop offset=".55" stop-color="#120F2B"/></linearGradient></defs>
    <circle cx="340" cy="442" r="190" fill="url(#glow)"/><rect x="304" y="414" width="72" height="56" fill="#FFD36E"/>
    <path d="M326 470q0-24 15-25t15 25Z" fill="#2A1B3F"/><circle cx="341" cy="437" r="9" fill="#2A1B3F"/>
    <rect y="480" width="500" height="270" fill="url(#down)"/>` +
      title(["small", "hours"], { y: 618, size: 98, font: "Avenir Next", fill: "#F6F0FF", weight: 800, spacing: -3, leading: 0.82 }) +
      tagline("3:07 a.m. Somebody is up.", 732, "#A79FE0")
  },

  "pigeon-run": () =>
    `<rect width="500" height="750" fill="#F8C32E"/>${
      times(18, (index) =>
        `<path d="M250 400 L${250 + 900 * Math.cos((index * Math.PI) / 9)} ${400 + 900 * Math.sin((index * Math.PI) / 9)} L${
          250 + 900 * Math.cos(((index + 0.5) * Math.PI) / 9)
        } ${400 + 900 * Math.sin(((index + 0.5) * Math.PI) / 9)}Z" fill="#FBD65D"/>`)
    }<g fill="#E2592F"><rect x="0" y="500" width="70" height="250"/><rect x="76" y="450" width="58" height="300"/><path d="M105 400l10 50h-20Z"/><rect x="142" y="530" width="80" height="220"/><rect x="286" y="520" width="66" height="230"/><rect x="360" y="440" width="62" height="310"/><rect x="430" y="495" width="80" height="255"/></g>
    <rect y="600" width="500" height="150" fill="#2B2350"/>
    <g stroke="#fff" stroke-width="9" stroke-linecap="round"><path d="M20 330h70M44 378h60M10 430h74"/></g>
    <g transform="translate(26 -6)"><path d="M112 398 L52 356 L60 412 L34 428 L120 452Z" fill="#3E4C82"/>
    <path d="M110 410 C120 330 210 316 262 340 C300 350 300 290 318 262 C340 230 396 238 398 282 C400 320 380 340 376 384 C370 460 300 506 226 500 C160 496 112 460 110 410Z" fill="#5C6FB5"/>
    <path d="M318 300 C330 330 372 334 392 312 C388 340 380 350 377 376 C344 384 314 356 318 300Z" fill="#48B08A"/>
    <path d="M140 408 C180 366 250 372 284 402 C256 452 190 464 140 408Z" fill="#3E4C82"/><path d="M168 412 C196 396 236 398 258 408" stroke="#8FA0DC" stroke-width="7" fill="none" stroke-linecap="round"/>
    <circle cx="362" cy="276" r="15" fill="#fff"/><circle cx="366" cy="276" r="7" fill="#1B1730"/><path d="M396 276 L440 292 L394 300Z" fill="#F08A24"/>
    <g stroke="#F06A3A" stroke-width="10" stroke-linecap="round" fill="none"><path d="M214 498 L180 548 L138 540 M180 548 L150 568"/><path d="M276 492 L318 540 L300 576 M300 576 l34 6"/></g></g>` +
    title(["PIGEON", "RUN"], { y: 136, size: 118, font: "Impact", fill: "#2B2350", weight: 400, spacing: 2, leading: 0.94 }) +
    title(["NOBODY MOVES IN THIS TOWN. HE DOES."], { y: 696, size: 18, font: "Avenir Next", fill: "#F8C32E", spacing: 2 }),

  hero: () =>
    sky([0, "#F3E3C3"], [1, "#E9C79A"]) +
    `<circle cx="250" cy="300" r="168" fill="#D8432E"/>
    <path d="M-30 500 C80 380 120 470 190 400 C262 326 150 250 232 186 C300 134 396 172 388 246 C384 286 340 296 318 274" fill="none" stroke="#12403F" stroke-width="54" stroke-linecap="round"/>
    <path d="M-30 500 C80 380 120 470 190 400 C262 326 150 250 232 186 C300 134 396 172 388 246 C384 286 340 296 318 274" fill="none" stroke="#1F6B66" stroke-width="30" stroke-linecap="round" stroke-dasharray="3 19"/>
    <path d="M346 238 C312 232 276 258 262 292 C286 296 296 288 306 300 C322 318 352 304 362 282Z" fill="#12403F"/><circle cx="322" cy="262" r="6" fill="#F3E3C3"/><path d="M264 292l-26 14 22 2M352 240l30-24-10 34" stroke="#12403F" stroke-width="7" fill="none"/>
    <path d="M0 610 Q150 520 300 560 T500 520 V750 H0Z" fill="#12403F"/><path d="M0 660 Q180 600 500 620 V750 H0Z" fill="#0B2A2A"/>` +
    person(262, 560, 84, "#0B2A2A") +
    `<path d="M284 576 L312 420" stroke="#0B2A2A" stroke-width="5"/><path d="M312 420l-8 22 14 2Z" fill="#0B2A2A"/><path d="M256 500 q-40 6-58-8 q16 30 56 34Z" fill="#D8432E"/>` +
    title(["HERO"], { y: 718, size: 112, font: "Rockwell", fill: "#F3E3C3", spacing: 14 }) +
    tagline("Stand still. Then don’t.", 62, "#8A3B22"),

  "elephants-dream": () =>
    sky([0, "#1C0F33"], [0.6, "#5B2C78"], [1, "#C2577C"]) + stars(60, 300, 3, "#F0C9FF") +
    gear(120, 190, 128, 18, "#371C55", "#26123E") + gear(392, 130, 96, 14, "#44235F", "#2B1645") +
    gear(356, 352, 138, 20, "#2B1444", "#4B2468") + gear(86, 420, 78, 12, "#4B2468", "#6B3480") +
    `<g stroke="#160A28" stroke-width="5" fill="none"><path d="M40 0 Q70 260 20 520M180 0 Q200 200 160 520M300 0 Q280 260 330 520M470 0 Q440 280 480 520"/></g>
    <path d="M0 536 Q250 500 500 536 V552 Q250 516 0 552Z" fill="#120720"/><g stroke="#120720" stroke-width="4">${
      times(13, (index) => `<path d="M${index * 42} ${505 - Math.sin((index / 12) * Math.PI) * 17}v38"/>`)
    }</g><path d="M0 504 Q250 470 500 504" stroke="#120720" stroke-width="4" fill="none"/>` +
    person(218, 524, 78, "#120720") + person(270, 524, 62, "#120720") +
    `<path d="M238 470 L246 528" stroke="#120720" stroke-width="4"/>` +
    title(["Elephants", "Dream"], { y: 636, size: 80, font: "Didot", fill: "#FFE9F3", leading: 0.86 }) +
    tagline("The machine is not asleep", 734, "#F7C4D6"),

  "tears-of-steel": () =>
    sky([0, "#0C1D29"], [0.55, "#2F6275"], [0.78, "#E7A85B"]) +
    `<g><path d="M120 470 V250 Q120 110 250 110 T380 250 V470Z" fill="#16303D"/><path d="M146 470 V262 Q146 138 250 138 T354 262 V470Z" fill="#21495A"/>
    <path d="M250 110v360M120 330h260M168 190h164" stroke="#16303D" stroke-width="6"/><g fill="#16303D">${
      times(6, (index) => `<circle cx="${160 + index * 36}" cy="350" r="5"/>`)
    }</g>
    <circle cx="198" cy="262" r="38" fill="#0C1D29"/><circle cx="302" cy="262" r="38" fill="#0C1D29"/><circle cx="198" cy="262" r="22" fill="#FF5A36"/><circle cx="302" cy="262" r="22" fill="#FF5A36"/><circle cx="198" cy="262" r="9" fill="#FFE2A8"/><circle cx="302" cy="262" r="9" fill="#FFE2A8"/>
    <path d="M302 296 q-13 26 0 36 q13-10 0-36Z" fill="#9FE4F2"/><path d="M196 392h108v18H196Z" fill="#0C1D29"/></g>
    <g fill="#081219">${
      [[0, 470, 62], [62, 440, 58], [120, 486, 54], [174, 456, 60], [234, 494, 50], [284, 450, 62], [346, 482, 52], [398, 436, 56], [454, 470, 60]]
        .map(([x, y, width], index) =>
          index % 2 === 0
            ? `<path d="M${x} 640V${y}h${width * 0.18}v-16h${width * 0.16}v-16h${width * 0.32}v16h${width * 0.16}v16h${width * 0.18}V640Z"/>`
            : `<path d="M${x} 640V${y}q${width * 0.3}-4 ${width * 0.34}-32h${width * 0.32}q${width * 0.04} 28 ${width * 0.34} 32V640Z"/>`
        ).join("")
    }</g><g fill="#F4B85F">${
      times(16, (index) => `<rect x="${14 + ((index * 61) % 470)}" y="${506 + (index % 4) * 24}" width="8" height="13"/>`)
    }</g><rect y="600" width="500" height="150" fill="#0B1A23"/><g stroke="#E7A85B" stroke-opacity=".35" stroke-width="3">${
      times(9, (index) => `<path d="M${30 + index * 52} ${612 + (index % 3) * 9}h34"/>`)
    }</g>` +
    title(["TEARS OF STEEL"], { y: 690, size: 56, font: "DIN Condensed", spacing: 8 }) +
    tagline("Say sorry to the robots", 62, "#B9DCE6"),

  "agent-327": () =>
    `<rect width="500" height="750" fill="#E4572E"/>${
      [300, 244, 188, 132].map((radius, index) =>
        `<circle cx="250" cy="352" r="${radius}" fill="${["#F08A3C", "#F7B34A", "#FBE3B0", "#16213A"][index]}"/>`
      ).join("")
    }<g fill="#16213A"><path d="M110 620 Q120 486 214 462 L286 462 Q380 486 390 620Z"/></g>
    <path d="M214 462 L250 540 L286 462 L268 440 H232Z" fill="#FBE3B0"/><path d="M250 486l-34-17v34ZM250 486l34-17v34Z" fill="#E4572E"/>
    <path d="M196 330 Q196 256 250 256 T304 330 Q306 430 250 452 Q194 430 196 330Z" fill="#F6C79A"/>
    <path d="M184 322 Q176 226 262 232 Q330 230 316 322 Q300 272 252 282 Q204 276 184 322Z" fill="#8A3B1E"/>
    <path d="M200 340h44v14q-4 18-22 18t-22-18ZM256 340h44v14q-4 18-22 18t-22-18Z" fill="#16213A"/><path d="M196 341h108" stroke="#16213A" stroke-width="6"/>
    <path d="M216 404 Q232 388 250 400 Q268 388 284 404 Q266 414 250 408 Q234 414 216 404Z" fill="#8A3B1E"/>
    <g transform="translate(398 250) rotate(28)" stroke="#16213A" stroke-width="9" fill="none"><circle cx="-16" cy="62" r="17"/><circle cx="20" cy="62" r="17"/><path d="M-10 46 L22 -60M14 46 L-18 -60" stroke-linecap="round"/></g>
    <rect y="610" width="500" height="140" fill="#16213A"/><g>${
      times(14, (index) => `<path d="M${index * 44 - 40} 610l22-22h22l-22 22Z" fill="${index % 2 ? "#E4572E" : "#fff"}"/>`)
    }</g>` +
    title(["AGENT 327"], { y: 688, size: 76, font: "Futura", fill: "#FBE3B0", spacing: 2, extra: "font-stretch=\"condensed\"" }) +
    title(["OPERATION BARBERSHOP"], { y: 724, size: 19, font: "Avenir Next", fill: "#F7B34A", spacing: 5 }),

  "the-quiet-station": () =>
    sky([0, "#08151C"], [0.62, "#14404A"], [0.7, "#3A7A78"]) + stars(120, 440, 17) +
    `<g fill="none" stroke="#F2C56B">${
      times(8, (index) =>
        `<circle cx="250" cy="196" r="${26 + index * 34}" stroke-width="${3.4 - index * 0.3}" opacity="${0.95 - index * 0.11}"/>`)
    }</g><circle cx="250" cy="196" r="9" fill="#FF6A4D"/>
    <g stroke="#050D12" stroke-width="5" fill="none"><path d="M250 200 L214 520M250 200 L286 520"/>${
      times(7, (index) => {
        const top = 240 + index * 40
        const half = (top - 200) * 0.1125
        const low = (top + 40 - 200) * 0.1125
        return `<path d="M${250 - half} ${top}L${250 + low} ${top + 40}M${250 + half} ${top}L${250 - low} ${top + 40}M${250 - half} ${top}H${250 + half}" stroke-width="3"/>`
      })
    }</g><path d="M130 560 Q180 506 250 512 T392 560Z" fill="#050D12"/><rect x="300" y="484" width="62" height="42" fill="#050D12"/><path d="M292 488 L331 462 L370 488Z" fill="#050D12"/><rect x="318" y="496" width="16" height="16" fill="#F2C56B"/>` +
    swell(550, 7, 150, 40, "#1C5158") + swell(584, 9, 190, 100, "#123A42") + swell(624, 10, 230, 10, "#0A232A") +
    title(["THE QUIET", "STATION"], { y: 668, size: 56, font: "Avenir Next Condensed", spacing: 9, weight: 800, leading: 0.96 }),

  "paper-comets": () => {
    const next = seeded(41)
    return sky([0, "#142A66"], [0.7, "#3F6FC4"], [1, "#F3B5A0"]) + stars(80, 520, 13, "#FFF3C4") +
      `<g transform="translate(306 214) rotate(38)">${
        times(30, (index) => {
          const x = (next() - 0.5) * (40 + index * 7)
          const size = 12 + next() * 22
          return `<g transform="translate(${x} ${96 + index * 13}) rotate(${next() * 90})" opacity="${1 - index / 36}"><rect width="${size}" height="${size * 0.8}" fill="#FBF3DF"/><path d="M3 4h${size - 6}M3 8h${size - 8}" stroke="#8D8674" stroke-width="1.500"/></g>`
        })
      }<path d="M0 -130 L46 -20 V80 L0 60Z" fill="#E9DFC6"/><path d="M0 -130 L-46 -20 V80 L0 60Z" fill="#FFFAEC"/><path d="M-46 20 L-92 98 L-46 80ZM46 20 L92 98 L46 80Z" fill="#E5533D"/><path d="M0 -130 L-21 -80 H21Z" fill="#E5533D"/><circle cy="-14" r="17" fill="#3F6FC4" stroke="#E5533D" stroke-width="6"/><g stroke="#A79F8A" stroke-width="2"><path d="M-36 30h26M-36 38h30M-36 46h22M10 30h26M10 38h20M10 46h26"/></g></g>
      <path d="M0 600 Q160 510 330 560 T500 540 V750 H0Z" fill="#0E1B40"/>` +
      person(106, 552, 66, "#0E1B40") + person(146, 546, 52, "#0E1B40") +
      title(["Paper", "Comets"], { y: 650, size: 84, font: "Chalkboard SE", fill: "#FFF6DC", leading: 0.84 })
  },

  "glass-orchard": () => {
    const next = seeded(59)
    const colors = ["#F7A8B8", "#A8D8F0", "#F9DFA0", "#B9E6C9", "#CDB9F0"]
    return sky([0, "#F7EDE6"], [0.6, "#E7DDF1"], [1, "#B9CCE6"]) +
      `<circle cx="250" cy="280" r="196" fill="#fff" opacity=".6"/>
      <g fill="none" stroke="#5D6F9E" stroke-linecap="round"><path d="M250 560 C246 470 258 430 248 360" stroke-width="18"/><path d="M249 420 C210 370 170 350 136 300M250 400 C290 350 330 340 366 286M249 370 C236 300 220 260 206 190M250 366 C268 300 286 260 300 186M180 350 C150 340 120 350 96 356M318 344 C350 342 380 350 404 346" stroke-width="7"/></g>${
        times(44, () => {
          const angle = next() * Math.PI * 2
          const reach = Math.sqrt(next()) * 176
          const x = 250 + Math.cos(angle) * reach
          const y = 268 + Math.sin(angle) * reach * 0.86
          const radius = 12 + next() * 22
          const color = colors[Math.floor(next() * colors.length)]
          return `<g><circle cx="${x}" cy="${y}" r="${radius}" fill="${color}" opacity=".72"/><circle cx="${x}" cy="${y}" r="${radius}" fill="none" stroke="#fff" stroke-width="2"/><path d="M${x - radius * 0.5} ${y - radius * 0.2}q${radius * 0.1}-${radius * 0.4} ${radius * 0.5}-${radius * 0.4}" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/></g>`
        })
      }<path d="M0 570 Q250 530 500 570 V750 H0Z" fill="#5D6F9E"/>` + person(344, 566, 62, "#39466E") +
      title(["Glass Orchard"], { y: 662, size: 66, font: "Didot" }) + tagline("Listen to it ripen", 702, "#DDE6F7")
  },

  "saltwater-hours": () =>
    sky([0, "#F6B26B"], [0.5, "#F7D9A8"]) + `<circle cx="250" cy="310" r="130" fill="#F26B4E"/>` +
    swell(400, 10, 170, 60, "#4FA5A8") +
    `<g transform="translate(250 396) rotate(-3)"><path d="M-150 0 H156 L128 54 H-122Z" fill="#14344A"/><path d="M-146 12H150" stroke="#F26B4E" stroke-width="7"/><rect x="-112" y="-40" width="206" height="40" fill="#FFF8EA"/><rect x="-84" y="-74" width="140" height="34" fill="#FFF8EA"/><rect x="-60" y="-100" width="60" height="26" fill="#FFF8EA"/><rect x="18" y="-118" width="26" height="44" fill="#F26B4E"/><rect x="18" y="-106" width="26" height="9" fill="#14344A"/><g fill="#14344A">${
      times(8, (index) => `<rect x="${-102 + index * 24}" y="-28" width="14" height="13" rx="2"/>`)
    }${times(5, (index) => `<rect x="${-74 + index * 25}" y="-64" width="14" height="12" rx="2"/>`)}</g><path d="M34 -122 q18-26 48-24 q32 2 52-18" stroke="#fff" stroke-width="13" fill="none" stroke-linecap="round" opacity=".8"/></g>` +
    swell(440, 16, 200, 20, "#2F868E") + swell(490, 18, 240, 130, "#1F6674") + swell(550, 18, 210, 60, "#174E5E") +
    swell(610, 18, 260, 170, "#0F3646") +
    `<g stroke="#14344A" stroke-width="4" fill="none" stroke-linecap="round"><path d="M84 190q12-14 22 0q10-14 22 0M128 150q8-10 16 0q8-10 16 0M392 176q10-12 18 0q9-12 18 0"/></g>` +
    title(["SALTWATER"], { y: 660, size: 66, font: "Avenir Next Condensed", spacing: 8, weight: 800 }) +
    title(["HOURS"], { y: 716, size: 56, font: "Avenir Next Condensed", spacing: 34, weight: 500, fill: "#F7D9A8" }) +
    tagline("One crossing per episode", 62, "#8A4A2C"),

  "paper-lanterns": () => {
    const next = seeded(83)
    const lantern = (x, y, size) =>
      `<g transform="translate(${x} ${y}) scale(${size})"><circle r="74" fill="url(#warm)"/><path d="M-26 -30 Q0 -40 26 -30 L21 32 Q0 38 -21 32Z" fill="#FFB347"/><path d="M-26 -30 Q0 -40 26 -30 L24.500 -10 Q0 -18 -24.500 -10Z" fill="#F4693B"/><path d="M-10 -34 L-8 35M10 -34 L8 35" stroke="#E0522C" stroke-width="1.500"/><ellipse cy="30" rx="13" ry="5" fill="#FFF2B8"/></g>`
    return `<defs><radialGradient id="warm"><stop offset="0" stop-color="#FFC566" stop-opacity=".65"/><stop offset="1" stop-color="#FFC566" stop-opacity="0"/></radialGradient></defs>` +
      sky([0, "#1B0E33"], [0.55, "#5A1F4D"], [0.74, "#C4474A"]) + stars(50, 300, 29, "#FFE1B8") +
      times(20, (index) => lantern(40 + next() * 420, 60 + next() * 340, 0.22 + (index / 20) * 0.5)) +
      lantern(150, 300, 1.25) + lantern(360, 210, 1.5) + ridge(530, 70, 8, 91, "#33112E") +
      `<rect y="530" width="500" height="220" fill="#220B24"/><g fill="#FFB347">${
        times(26, () => `<rect x="${next() * 480}" y="${545 + next() * 70}" width="${10 + next() * 34}" height="3" rx="1.500" opacity="${0.2 + next() * 0.5}"/>`)
      }</g><path d="M196 556 h108 l-18 18 h-72Z" fill="#0E0412"/>` + person(250, 560, 48, "#0E0412") +
      title(["Paper", "Lanterns"], { y: 640, size: 78, font: "Palatino", fill: "#FFE9C7", leading: 0.86 })
  },

  "late-show": () =>
    `<rect width="500" height="750" fill="#5E0F1C"/>${
      times(11, (index) =>
        `<rect x="${index * 46 - 4}" width="23" height="750" fill="#7E1726"/><rect x="${index * 46 + 19}" width="7" height="750" fill="#470A14"/>`)
    }<defs><linearGradient id="spot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF0C2" stop-opacity=".85"/><stop offset="1" stop-color="#FFF0C2" stop-opacity=".12"/></linearGradient></defs>
    <path d="M216 -20 H284 L420 590 H80Z" fill="url(#spot)"/><ellipse cx="250" cy="590" rx="170" ry="30" fill="#FFE3A0"/>
    <rect y="600" width="500" height="150" fill="#1C0509"/>
    <g><rect x="246" y="330" width="8" height="250" fill="#1C0509"/><ellipse cx="250" cy="584" rx="54" ry="11" fill="#1C0509"/>
    <rect x="204" y="176" width="92" height="156" rx="46" fill="#C9CDD6"/><rect x="204" y="176" width="92" height="156" rx="46" fill="none" stroke="#1C0509" stroke-width="7"/><g stroke="#1C0509" stroke-width="7"><path d="M208 222h84M204 246h92M204 270h92M208 294h84"/><path d="M250 180v42" stroke-width="5"/></g></g>` +
    title(["LATE SHOW"], { y: 688, size: 62, font: "Futura", fill: "#FFE3A0", spacing: 3 }) +
    tagline("Nobody goes home before the last joke", 728, "#E58B8B")
}

const wanted = process.argv.slice(2)
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH === undefined ? {} : { executablePath: process.env.CHROMIUM_PATH }
)
const page = await browser.newPage({ viewport: { width: 480, height: 720 } })
for (const [id, draw] of Object.entries(posters)) {
  if (wanted.length > 0 && !wanted.includes(id)) continue
  await page.setContent(
    `<style>*{margin:0}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="480" height="720" viewBox="0 0 500 750">${draw()}</svg>`
  )
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(out, `${id}.jpg`), type: "jpeg", quality: 86 })
  console.log(`${id}.jpg`)
}
await browser.close()
