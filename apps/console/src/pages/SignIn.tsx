import { type FormEvent, useState } from "react"
import { callHome, refreshSession } from "../client.ts"
import { tell } from "../text.ts"
import { Button, CenteredCard, ErrorCallout, Field, Input, Logo, Told } from "../ui"

/** The console's password is Quai Home's `QUAI_HOME_PASSWORD`. */
export function SignInPage() {
  const [password, setPassword] = useState("")
  const [error, setError] = useState<unknown>(null)
  const [signingIn, setSigningIn] = useState(false)

  const signIn = async (event: FormEvent) => {
    event.preventDefault()
    setSigningIn(true)
    setError(null)
    try {
      await callHome((api) => api.session.signIn({ payload: { password } }))
      await refreshSession()
    } catch (failure) {
      setError(failure)
    } finally {
      setSigningIn(false)
    }
  }

  return (
    <CenteredCard
      title={
        <span className="flex items-center gap-3">
          <Logo />Quai
        </span>
      }
    >
      <form onSubmit={signIn} className="flex flex-col gap-4">
        <ErrorCallout error={error} />
        <Field
          label={tell("signIn.password")}
          hint={<Told text="signIn.passwordHint" />}
        >
          <Input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            autoFocus
            required
          />
        </Field>
        <Button type="submit" disabled={signingIn}>
          {signingIn ? tell("signIn.signingIn") : tell("signIn.signIn")}
        </Button>
      </form>
    </CenteredCard>
  )
}

/** No `QUAI_HOME_PASSWORD`: nothing to sign in with, and the console holds the services' keys. */
export function LockedPage() {
  return (
    <CenteredCard
      title={
        <span className="flex items-center gap-3">
          <Logo />Quai
        </span>
      }
    >
      <p className="text-body leading-relaxed text-muted">
        <Told text="signIn.locked" />
      </p>
    </CenteredCard>
  )
}
