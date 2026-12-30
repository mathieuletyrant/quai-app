// @vitest-environment happy-dom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useSave } from "./load.ts"

/** Renders a component that uses `useSave` alone: `shown` is what the hook last gave it. */
const render = (request: () => Promise<void>) => {
  const rendered: { shown?: ReturnType<typeof useSave> } = {}
  const root = createRoot(document.createElement("div"))
  act(() =>
    root.render(createElement(() => {
      rendered.shown = useSave(request)
      return null
    }))
  )
  return { shown: () => rendered.shown!, unmount: () => act(() => root.unmount()) }
}

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true))
afterEach(() => vi.unstubAllGlobals())

it("is saving until the request ends, with no error when it worked", async () => {
  let answer = () => {}
  const { shown, unmount } = render(() => new Promise<void>((resolve) => (answer = resolve)))
  expect(shown().isSaving).toBe(false)
  // A button gives no event.
  act(() => void shown().save())
  expect(shown().isSaving).toBe(true)
  await act(async () => answer())
  expect([shown().isSaving, shown().saveError]).toEqual([false, null])
  unmount()
})

it("a form's own sending is stopped; a refusal is kept until it is saved again", async () => {
  const refusal = new Error("refused")
  const request = vi.fn<() => Promise<void>>().mockRejectedValueOnce(refusal).mockResolvedValueOnce()
  const { shown, unmount } = render(request)
  const preventDefault = vi.fn()
  await act(() => shown().save({ preventDefault } as unknown as Parameters<ReturnType<typeof useSave>["save"]>[0]))
  expect(preventDefault).toHaveBeenCalledOnce()
  expect([shown().isSaving, shown().saveError]).toEqual([false, refusal])
  await act(() => shown().save())
  expect([shown().isSaving, shown().saveError]).toEqual([false, null])
  unmount()
})
