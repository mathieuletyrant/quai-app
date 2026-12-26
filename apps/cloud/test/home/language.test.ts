import { describe, expect, it } from "@effect/vitest"
import { builtInFlows, type Flow, inEveryLanguage, inLanguage, inLanguageDeep, isSaid, QuaiApi } from "@quai/api"
import { AnswersInLanguage } from "@quai/domain/http/AnswersInLanguage.ts"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { connectedHome, TestApp } from "../testApp.ts"

/** The domain's routes on a port, each answer in the language its request asks for. */
const Server = HttpRouter.serve(Layer.mergeAll(HttpApiBuilder.layer(QuaiApi), AnswersInLanguage)).pipe(
  Layer.provideMerge(TestApp)
)

/** Posts JSON on the port: what it answers, read as JSON. */
const posted = (path: string, body: unknown) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    const response = yield* client.execute(HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body)))
    return (yield* response.json) as Record<string, string>
  })

/** A paired iPhone's token. No Quai Home in front here: the console's routes answer on the port. */
const paired = Effect.gen(function*() {
  const qr = yield* posted("/console-api/pairing-codes", { serverUrls: [] })
  const iphone = { code: qr.code, name: "iPhone", apnsEnvironment: "development" }
  return (yield* posted("/api/devices", iphone)).token!
})

/** What the iPhone reads at `path`, asking for these languages (none: an app from before). */
const read = (token: string, path: string, acceptLanguage?: string) =>
  Effect.gen(function*() {
    const client = yield* HttpClient.HttpClient
    const request = HttpClientRequest.get(path).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.setHeaders(acceptLanguage === undefined ? {} : { "accept-language": acceptLanguage })
    )
    const response = yield* client.execute(request)
    return { status: response.status, text: yield* response.text }
  })

const names = (text: string) => (JSON.parse(text) as ReadonlyArray<Flow>).map((flow) => flow.name)
const labels = (text: string) => (JSON.parse(text) as ReadonlyArray<Flow>)[0]!.steps.map((step) => step.label)

describe("an answer's language", () => {
  it.effect("is the one the iPhone asks for: its built-in flows read in French, or in English", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const token = yield* paired
      const french = yield* read(token, "/api/flows", "fr-FR,fr;q=0.9,en;q=0.8")
      expect(french.status).toBe(200)
      expect(names(french.text)).toEqual(["Téléchargement", "Lecture", "Demandes"])
      expect(labels(french.text)).toEqual(["Recherche", "Téléchargement", "Import", "Prêt à regarder"])
      const english = yield* read(token, "/api/flows", "en-GB")
      expect(names(english.text)).toEqual(["Download", "Playback", "Requests"])
      expect(labels(english.text)).toEqual(["Searching", "Downloading", "Importing", "Ready to watch"])
    }).pipe(Effect.provide(Server)))

  it.effect("is English for an app from before, which names none, and for a language Quai isn't in", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const token = yield* paired
      expect(names((yield* read(token, "/api/flows")).text)).toEqual(["Download", "Playback", "Requests"])
      expect(names((yield* read(token, "/api/flows", "es-ES")).text)).toEqual(["Download", "Playback", "Requests"])
    }).pipe(Effect.provide(Server)))

  it.effect("a refusal's message is in the language asked for too: a pairing code that is unknown", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const refusal = (acceptLanguage?: string) =>
        Effect.gen(function*() {
          const client = yield* HttpClient.HttpClient
          const response = yield* client.execute(
            HttpClientRequest.post("/api/devices").pipe(
              HttpClientRequest.setHeaders(acceptLanguage === undefined ? {} : { "accept-language": acceptLanguage }),
              HttpClientRequest.bodyJsonUnsafe({ code: "nope", name: "iPhone", apnsEnvironment: "development" })
            )
          )
          return (yield* response.json) as { readonly _tag: string; readonly message: string }
        })
      expect(yield* refusal("fr-FR")).toStrictEqual({
        _tag: "InvalidPairingCode",
        message: "Ce code est inconnu, déjà utilisé ou expiré."
      })
      expect(yield* refusal()).toStrictEqual({
        _tag: "InvalidPairingCode",
        message: "This code is unknown, used or expired."
      })
    }).pipe(Effect.provide(Server)))

  it.effect("never leaves a text in both languages in an answer, a refusal's message included", () =>
    Effect.gen(function*() {
      yield* connectedHome
      const token = yield* paired
      for (const path of ["/api/flows", "/api/flows/catalog", "/api/flows/actions", "/api/health", "/api/nowhere"]) {
        for (const language of ["fr", "en", undefined]) {
          expect(isSaid((yield* read(token, path, language)).text)).toBe(false)
        }
      }
    }).pipe(Effect.provide(Server)))
})

describe("a built-in flow's words", () => {
  const download = builtInFlows[0]!
  const read = (flow: Flow, language: "en" | "fr") => inLanguageDeep(inEveryLanguage(flow), language)

  it("follow the language again once saved in one: nobody rewrote them", () => {
    // What an iPhone in French sends back when it only turns the flow off.
    const saved = { ...inLanguageDeep(download, "fr"), enabled: false }
    expect(saved.name).toBe("Téléchargement")
    expect(read(saved, "en").name).toBe("Download")
    expect(read(saved, "en").steps.map((step) => step.label)).toEqual([
      "Searching",
      "Downloading",
      "Importing",
      "Ready to watch"
    ])
    expect(read(saved, "en").enabled).toBe(false)
  })

  it("stay as their owner rewrote them, in every language", () => {
    const steps = download.steps.map((step) => step.id === "available" ? { ...step, label: "Popcorn time" } : step)
    const renamed = { ...inLanguageDeep({ ...download, steps }, "en"), name: "Films" }
    expect(read(renamed, "fr").name).toBe("Films")
    expect(read(renamed, "fr").steps.map((step) => step.label)).toEqual([
      "Recherche",
      "Téléchargement",
      "Import",
      "Popcorn time"
    ])
  })

  it("a flow of the iPhone's own is left as it is, even named as a built-in one", () => {
    const own = { ...inLanguageDeep(download, "en"), id: "mine", builtIn: false }
    expect(inEveryLanguage(own)).toEqual(own)
  })

  it("a flow from before Quai was in French reads in French too", () => {
    const before = inLanguageDeep(download, "en")
    expect(inLanguage(inEveryLanguage(before).name, "fr")).toBe("Téléchargement")
  })
})
