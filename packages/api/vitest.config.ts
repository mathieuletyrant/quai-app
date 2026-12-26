import { defineConfig } from "vitest/config"
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // A text of Quai Home's equals its English: see the file.
    setupFiles: ["./test/englishTexts.ts"]
  }
})
