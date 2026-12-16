import effect from "@effect/eslint-plugin"
import js from "@eslint/js"
import reactHooks from "eslint-plugin-react-hooks"
import sonarjs from "eslint-plugin-sonarjs"
import globals from "globals"
import tseslint from "typescript-eslint"

// typescript-eslint parses with the root's TypeScript 5 (`typescript` in the root package.json): the packages build
// with TypeScript 7, which has no JavaScript API.
const serverSyntax = [
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message: "Time goes through Clock (Clock.currentTimeMillis), so TestClock moves it."
  },
  { selector: "ThrowStatement", message: "Fail with a Data.TaggedError (Effect.fail), never throw." },
  { selector: ":function[async=true]", message: "No async on the server: write an Effect." },
  { selector: "NewExpression[callee.name='Promise']", message: "No Promise on the server: write an Effect." },
  {
    selector: "CallExpression[callee.property.name='then']",
    message: "No Promise on the server: write an Effect."
  }
]
const fixIdPrefix =
  "/^(blocked|missing-movie|unmonitored-(movie|series)|missing-season|deletion|low-ratio|ratio-back|removal)-/"

export default tseslint.config(
  { ignores: ["**/node_modules/", "**/dist/", ".claude/worktrees/", "apps/ios/", "apps/site/public/", "**/*.json"] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js}"],
    plugins: { "@effect": effect },
    rules: {
      "@effect/dprint": ["error", {
        config: {
          indentWidth: 2,
          lineWidth: 120,
          semiColons: "asi",
          quoteStyle: "alwaysDouble",
          trailingCommas: "never",
          operatorPosition: "maintain",
          "arrowFunction.useParentheses": "force"
        }
      }],
      // Names say what a value is. Uppercase type parameters (`<A, E>`) aren't checked.
      "id-length": ["error", { min: 2, exceptions: ["_"], properties: "never" }],
      // A leading underscore marks a value left out on purpose (`const { detail: _, ...rest } = alert`).
      "@typescript-eslint/no-unused-vars": ["error", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        destructuredArrayIgnorePattern: "^_",
        ignoreRestSiblings: true
      }]
    }
  },
  {
    files: ["**/test/**", "**/*.test.{ts,tsx}"],
    // Fakes hold what the code under test sent, whatever its shape.
    rules: { "@typescript-eslint/no-explicit-any": "off" }
  },
  {
    files: ["**/*.{ts,tsx}"],
    // A function a reader takes in at once: cognitive complexity counts what makes code hard to follow (nesting,
    // breaks in the flow), not each `case` of a flat switch.
    plugins: { sonarjs },
    rules: {
      "sonarjs/cognitive-complexity": ["error", 15],
      // Bugs and dead code only (a copy-pasted branch or condition, a value written and never read, an error never
      // thrown, a test left on `.only`): no style rule, and none that needs type information, which this config has not.
      ...Object.fromEntries(
        [
          "no-all-duplicated-branches",
          "no-duplicated-branches",
          "no-identical-conditions",
          "no-identical-expressions",
          "no-identical-functions",
          "no-gratuitous-expressions",
          "no-invariant-returns",
          "no-redundant-jump",
          "no-unused-collection",
          "no-empty-collection",
          "no-element-overwrite",
          "no-dead-store",
          "no-redundant-assignments",
          "no-useless-increment",
          "non-existent-operator",
          "no-unthrown-error",
          "no-unenclosed-multiline-block",
          "no-same-line-conditional",
          "no-collection-size-mischeck",
          "prefer-single-boolean-return",
          "no-redundant-boolean",
          "no-inverted-boolean-check",
          "no-globals-shadowing",
          "no-exclusive-tests",
          "no-incomplete-assertions"
        ].map((rule) => [`sonarjs/${rule}`, "error"])
      ),
      "max-depth": ["error", 3],
      "max-params": ["error", 4],
      "max-nested-callbacks": ["error", 5]
    }
  },
  {
    files: [
      "apps/cloud/src/**/*.ts",
      "apps/home/src/**/*.ts",
      "packages/api/src/**/*.ts",
      "packages/domain/src/**/*.ts"
    ],
    // Everything is an Effect, errors are tagged, time goes through Clock.
    rules: { "no-restricted-syntax": ["error", ...serverSyntax] }
  },
  {
    files: ["packages/domain/src/**/*.ts"],
    ignores: ["packages/domain/src/fixes/FixId.ts"],
    // A fix id the server mints and reads back is made and parsed in FixId.ts only.
    rules: {
      "no-restricted-syntax": [
        "error",
        ...serverSyntax,
        ...[`Literal[value=${fixIdPrefix}]`, `TemplateElement[value.raw=${fixIdPrefix}]`]
          .map((selector) => ({ selector, message: "Make or parse a fix id with fixes/FixId.ts." }))
      ]
    }
  },
  {
    files: ["apps/console/src/**/*.tsx"],
    // Theme tokens only, no arbitrary colour, type size or radius.
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/\\[#[0-9a-fA-F]{3,8}\\]|text-\\[\\d+px\\]|rounded-\\[\\d+px\\]/]",
          message: "Use a theme token from styles.css (add one if needed), not an arbitrary value."
        },
        {
          selector: "TemplateElement[value.raw=/\\[#[0-9a-fA-F]{3,8}\\]|text-\\[\\d+px\\]|rounded-\\[\\d+px\\]/]",
          message: "Use a theme token from styles.css (add one if needed), not an arbitrary value."
        },
        {
          // States go through <Async> and early returns.
          selector: "JSXExpressionContainer ConditionalExpression > ConditionalExpression.alternate",
          message: "No ternary chain in markup: <Async> for loading/offline/failed, an early return for the rest."
        }
      ]
    }
  },
  {
    files: ["packages/domain/src/**/*.ts"],
    // The domain runs on a home link, in whichever image provides it: nothing of an image (server, WebSocket, disk).
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          regex: "^(@quai/(cloud|home)|@effect/platform|ws$|node:(?!crypto$))",
          message:
            "The domain holds nothing of an image: the server, the WebSocket and the disk are apps/cloud's or apps/home's."
        }]
      }]
    }
  },
  {
    files: ["apps/cloud/src/**/*.ts"],
    // Quai Cloud relays and pushes for many homes: it computes nothing for one and keeps nothing on disk.
    rules: {
      "no-restricted-imports": ["error", {
        paths: [
          {
            name: "node:fs",
            importNames: [
              "writeFile",
              "writeFileSync",
              "appendFile",
              "appendFileSync",
              "mkdir",
              "mkdirSync",
              "createWriteStream",
              "rm",
              "rmSync",
              "unlink",
              "unlinkSync",
              "renameSync",
              "copyFileSync"
            ],
            message: "Quai Cloud stores nothing on disk: a home's data lives in Quai Home."
          },
          { name: "node:fs/promises", message: "Quai Cloud stores nothing on disk: a home's data lives in Quai Home." }
        ],
        patterns: [
          { regex: "sql|sqlite", message: "Quai Cloud has no database: a home's data lives in Quai Home." },
          {
            regex: "^@quai/domain/(?!(home|push)/|PublicAccess\\.ts$|Version\\.ts$)",
            message:
              "Quai Cloud computes nothing for a home: services, flows and pages are the domain's, run by Quai Home."
          }
        ]
      }]
    }
  },
  {
    files: ["apps/console/src/pages/**/*.{ts,tsx}", "apps/console/src/*.{ts,tsx}"],
    // ui/ is the single source of the look, re-exported by ui/index.ts.
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{ regex: "/ui/.+", message: "Import from \"../ui\" (ui/index.ts), not a ui/ file." }]
      }]
    }
  },
  {
    files: ["apps/cloud/test/**/*.ts", "apps/home/test/**/*.ts", "packages/*/test/**/*.ts"],
    // Time in tests moves with TestClock.adjust: a real wait is slow and flaky.
    rules: {
      "no-restricted-globals": ["error", { name: "setTimeout", message: "Move time with TestClock.adjust." }],
      "no-restricted-properties": ["error", { object: "vi", property: "useFakeTimers", message: "Use TestClock." }]
    }
  },
  { files: [".github/**/*.mjs"], languageOptions: { globals: globals.node } },
  // Draws in a browser page it drives from Node.
  { files: ["apps/site/posters/*.mjs"], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  {
    files: ["apps/console/**/*.tsx"],
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules
  }
)
