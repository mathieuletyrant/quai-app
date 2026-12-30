import { Effect, Option } from "effect"
import type { ClientInstance } from "./downloadClients.ts"

/** What a download client answered; None: it didn't. */
export interface ClientAnswer<A, C extends ClientInstance = ClientInstance> {
  readonly client: C
  readonly answer: Option.Option<A>
}

/**
 * What each of the home's download clients answered to one same question: which did, which didn't, and
 * how the app is told so. Kept in memory only, never in a document: a copy would lose what it can say.
 */
export class ClientAnswers<A, C extends ClientInstance = ClientInstance> {
  readonly answers: ReadonlyArray<ClientAnswer<A, C>>

  constructor(answers: ReadonlyArray<ClientAnswer<A, C>>) {
    this.answers = answers
  }

  /** Every client asked at once. */
  static ask<A, C extends ClientInstance, E>(
    clients: ReadonlyArray<C>,
    question: (client: C) => Effect.Effect<Option.Option<A>, E>
  ): Effect.Effect<ReadonlyArray<ClientAnswer<A, C>>, E> {
    return Effect.forEach(
      clients,
      (client) => Effect.map(question(client), (answer) => ({ client, answer })),
      { concurrency: "unbounded" }
    )
  }

  /** The clients that answered, with what they said. */
  get answered(): ReadonlyArray<{ readonly client: C; readonly answer: A }> {
    return this.answers.flatMap(({ answer, client }) => Option.isSome(answer) ? [{ client, answer: answer.value }] : [])
  }

  /** The clients that didn't answer. */
  get silent(): ReadonlyArray<C> {
    return this.answers.flatMap(({ answer, client }) => Option.isNone(answer) ? [client] : [])
  }

  /**
   * The silent ones as the app is told them: each service once, and their names when one of them is an
   * instance (GLOSSARY) its service's name doesn't say.
   */
  get notAnswering(): {
    readonly unavailable: ReadonlyArray<C["service"]>
    readonly unavailableNames?: ReadonlyArray<string>
  } {
    const { silent } = this
    return {
      unavailable: [...new Set(silent.map((client): C["service"] => client.service))],
      ...(silent.some((client) => client.instance !== undefined)
        ? { unavailableNames: silent.map((client) => client.name) }
        : {})
    }
  }
}
