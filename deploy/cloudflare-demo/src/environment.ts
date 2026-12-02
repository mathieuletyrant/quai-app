/** The Worker's secrets for the demo: the APNs key it pushes with, the hosted Quai Cloud's. */
export interface DemoSettings {
  readonly QUAI_APNS_KEY?: string
  readonly QUAI_APNS_KEY_ID?: string
  readonly QUAI_APNS_TEAM_ID?: string
}

const names = ["QUAI_APNS_KEY", "QUAI_APNS_KEY_ID", "QUAI_APNS_TEAM_ID"] as const satisfies ReadonlyArray<
  keyof DemoSettings
>

/**
 * The preview server's environment: the APNs key, when its three parts are set and not blank, so
 * an iPhone paired to the demo gets its Live Activities (a flow's Test, App Review); else none,
 * and the demo pushes nothing rather than with a broken key.
 */
export const containerEnvironment = (settings: DemoSettings): Record<string, string> => {
  const values = names.map((name) => [name, settings[name]?.trim() ?? ""] as const)
  return values.every(([, value]) => value !== "") ? Object.fromEntries(values) : {}
}
