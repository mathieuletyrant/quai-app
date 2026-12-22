import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const repo = join(import.meta.dirname, "..", "..", "..")
const read = (path: string) => readFileSync(join(repo, path), "utf8")
const sourcesOf = (dir: string): Array<string> =>
  readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourcesOf(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.") ? [path] : []
  })

describe("the repo's rules", () => {
  it("no source names a host: Quai ships generic images, the Umbrel packaging lives in the store", () => {
    const sources = ["apps/cloud/src", "apps/home/src", "apps/console/src", "packages/api/src", "packages/domain/src"]
      .flatMap(sourcesOf)
    expect(sources.filter((path) => /umbrel|casaos|unraid|truenas|synology/i.test(read(path)))).toEqual([])
  })

  it("effect and @effect/* move together, at one exact version, through the catalog: their http, http-api and sql are unstable", () => {
    const catalog = read("pnpm-workspace.yaml")
    const pinned = ["effect", "\"@effect/platform-node\"", "\"@effect/vitest\""]
      .map((name) => new RegExp(`\\n\\s+${name}: (\\S+)\\n`).exec(catalog)?.[1])
    expect(pinned[0]).toMatch(/^\d+\.\d+\.\d+$/)
    expect(pinned).toEqual([pinned[0], pinned[0], pinned[0]])
    const packages = ["apps/cloud", "apps/home", "apps/console", "packages/api", "packages/domain"]
    for (const dir of packages) {
      const manifest = JSON.parse(read(`${dir}/package.json`))
      const versions = Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
        .filter(([name]) => name === "effect" || name.startsWith("@effect/"))
        .filter(([name]) => name !== "@effect/eslint-plugin")
      for (const [name, version] of versions) expect(`${dir} ${name} ${version}`).toBe(`${dir} ${name} catalog:`)
    }
  })
})
