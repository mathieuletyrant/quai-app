import { type InstanceId, instanceName, isLaterInstance, type ServiceInstance } from "@quai/api"

/** What tells one instance (GLOSSARY) of a download client from the others, as Quai Home knows it. */
export interface InstanceInfo {
  /** The name the user gave it. */
  readonly name?: string
  /** GLOSSARY: Files on another server. */
  readonly filesOnAnotherServer?: boolean
  /** Where Quai Home reaches it (`plainAddress`): what Cleanuparr's clients are matched with. */
  readonly address?: string
}

/** The instances Quai Home reaches, and what tells them apart: a home as whoever picks one reads it. */
export interface HomeInstances {
  readonly services: ReadonlyArray<InstanceId>
  /** Of the download clients; an instance missing has Quai's own name, and its files are here. */
  readonly instances?: Partial<Record<InstanceId, InstanceInfo>>
}

/** An instance's name: the user's, else its service's, with its number after the first. */
export const nameIn = (home: Pick<HomeInstances, "instances">, id: InstanceId) =>
  instanceName(id, home.instances?.[id]?.name)

/** An instance as the app tells it from the others; undefined for a service's first that the user didn't name. */
export const toldApart = (home: Pick<HomeInstances, "instances">, id: InstanceId): ServiceInstance | undefined =>
  isLaterInstance(id) || home.instances?.[id]?.name !== undefined ? { id, name: nameIn(home, id) } : undefined

/** `toldApart`, as the field of what the app reads. */
export const instanceField = (instance: ServiceInstance | undefined) => instance === undefined ? {} : { instance }

/**
 * An address as two programs write it alike: its host in lower case, its port even when it is the
 * scheme's own, its path without its last slash; never its login. Undefined for one Quai can't read.
 */
export const plainAddress = (address: string): string | undefined => {
  const written = /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `http://${address}`
  if (!URL.canParse(written)) return undefined
  const { hostname, pathname, port, protocol } = new URL(written)
  return `${hostname}:${port === "" ? (protocol === "https:" ? "443" : "80") : port}${pathname.replace(/\/+$/, "")}`
}
