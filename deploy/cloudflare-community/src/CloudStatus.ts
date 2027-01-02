/** What is read of the hosted Quai Cloud's `GET /status` (`apps/cloud/src/Status.ts`). */
export interface CloudStatus {
  readonly version: string
  readonly uptimeSeconds: number
  readonly linked: ReadonlyArray<{
    readonly homeId: string
    readonly homeVersion: string
    readonly protocol: number
  }>
}

export const readCloudStatus = async (url: string, token: string): Promise<CloudStatus> => {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000)
  })
  if (!response.ok) throw new Error(`Quai Cloud didn't give its status: ${response.status}`)
  return response.json()
}
