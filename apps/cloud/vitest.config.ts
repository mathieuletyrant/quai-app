import { defineConfig } from "vitest/config"
// The files share their workers' modules (Effect is imported once per worker, not once per file): no
// test may keep state in a module or a global, each builds its own layers.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    isolate: false,
    // A text of Quai Home's equals its English: see the file.
    setupFiles: ["../../packages/api/test/englishTexts.ts"]
  }
})
