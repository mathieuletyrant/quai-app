import { inLanguage, jsonInLanguage, languageOf } from "@quai/api"
import { Effect } from "effect"
import { HttpBody, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

const isJson = (contentType: string) => contentType.startsWith("application/json")
const isText = (contentType: string) => contentType.startsWith("text/")

/**
 * Every answer of the routes in the language its request asks for (`Accept-Language`; English without it: an app
 * from before, Quai Home's console). Quai Home's texts are written in every language (`say`) until here, the one
 * place they leave from in an answer; a notification's is `PlainNotification`'s and `Notifier`'s.
 */
export const AnswersInLanguage = HttpRouter.middleware((httpEffect) =>
  Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const response = yield* httpEffect
    const body = response.body
    // A stream or a file is none of Quai Home's texts.
    if (body._tag !== "Uint8Array" || !(isJson(body.contentType) || isText(body.contentType))) return response
    const language = languageOf(request.headers["accept-language"])
    const written = body.text ?? new TextDecoder().decode(body.body)
    const read = isJson(body.contentType) ? jsonInLanguage(written, language) : inLanguage(written, language)
    return read === written ? response : HttpServerResponse.setBody(response, HttpBody.text(read, body.contentType))
  }), { global: true })
