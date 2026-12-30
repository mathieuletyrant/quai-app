import { cleanuparrDownloadCleanerReader } from "./cleanuparrDownloadCleaner.ts"
import type { DownloadCleanerReader } from "./DownloadCleaner.ts"

/** Every service whose download cleaner Quai reads. */
export const downloadCleaners: ReadonlyArray<DownloadCleanerReader> = [cleanuparrDownloadCleanerReader]

/** The home's download cleaner: the first Quai Home reaches, in `downloadCleaners`' order. */
export const downloadCleanerOf = (services: ReadonlyArray<string>): DownloadCleanerReader | undefined =>
  downloadCleaners.find(({ service }) => services.includes(service))
