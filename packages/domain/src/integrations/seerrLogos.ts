import type { SeerrLogo } from "@quai/api"
import { type ListedRow, madeBy, moviesPath, type SeerrSlider, seriesPath, SliderType } from "./seerrLists.ts"

/**
 * The studios and the networks (GLOSSARY) of Seerr's own home page. Its API says only whether each
 * row is enabled: which ones it holds, and their logos on TMDB, are written in Seerr's web page
 * (src/components/Discover/StudioSlider and NetworkSlider), so they are here too, in its order.
 */
type Made = readonly [tmdbId: number, name: string, logo: string]

const studios: ReadonlyArray<Made> = [
  [2, "Disney", "wdrCwmRnLFJhEoH8GSfymY85KHT"],
  [127928, "20th Century Studios", "h0rjX5vjW5r8yEnUBStFarjcLT4"],
  [34, "Sony Pictures", "GagSvqWlyPdkFHMfQ3pNq6ix9P"],
  [174, "Warner Bros. Pictures", "ky0xOc5OrhzkZ1N6KyUxacfQsCk"],
  [33, "Universal", "8lvHyhjr8oUKOOy2dKXoALWKdp0"],
  [4, "Paramount", "fycMZt242LVjagMByZOLUGbCvv3"],
  [3, "Pixar", "1TjvGVDMYsj6JBxOAkUHpPEwLf7"],
  [521, "Dreamworks", "kP7t6RwGz2AvvTkvnI1uteEwHet"],
  [420, "Marvel Studios", "hUzeosd33nzE5MCNsZxCGEKTXaQ"],
  [9993, "DC", "2Tc1P3Ac8M479naPp1kYT3izLS5"],
  [41077, "A24", "1ZXsGaFPgrgS6ZZGS37AqD5uU12"]
]

const networks: ReadonlyArray<Made> = [
  [213, "Netflix", "wwemzKWzjKYJFfCeiB57q3r4Bcm"],
  [2739, "Disney+", "gJ8VX6JSu3ciXHuC2dDGAo2lvwM"],
  [1024, "Prime Video", "ifhbNuuVnlwYy5oXA5VIb2YR8AZ"],
  [2552, "Apple TV+", "4KAy34EHvRM25Ih8wb82AuGU7zJ"],
  [453, "Hulu", "pqUTCleNUiTLAVlelGxUgWn1ELh"],
  [49, "HBO", "tuomPhY2UtuPTqqFnKMVHvSb724"],
  [4353, "Discovery+", "1D1bS3Dyw4ScYnFWTlBOvJXC3nb"],
  [2, "ABC", "ndAvF4JLsliGreX87jAc9GdjmJY"],
  [19, "FOX", "1DSpHrWyOORkL9N2QHX7Adt31mQ"],
  [359, "Cinemax", "6mSHSquNpfLgDdv6VnOOvC5Uz2h"],
  [174, "AMC", "pmvRmATOCaDykE6JrVoeYxlFHw3"],
  [67, "Showtime", "Allse9kbjiP6ExaQrnSpIhkurEi"],
  [318, "Starz", "8GJjw3HHsAJYwIWKIPBPfqMxlEa"],
  [71, "The CW", "ge9hzeaU7nMtQ4PjkFlc68dGAJ9"],
  [6, "NBC", "o3OedEP0f9mfZr33jz2BfXOUK5"],
  [16, "CBS", "nm8d7P7MJNiBLdgIzUK0gkuEA4r"],
  [4330, "Paramount+", "fi83B1oztoS47xxcemFdPMhIzK"],
  [4, "BBC One", "mVn7xESaTNmjBUyUtGNvDQd3CT1"],
  [56, "Cartoon Network", "c5OC6oVCg6QP4eqzW6XIq17CQjI"],
  [80, "Adult Swim", "9AKyspxVzywuaMuZ1Bvilu8sXly"],
  [13, "Nickelodeon", "ikZXxg6GnwpzqiZbRPhJGaZapqB"],
  [3353, "Peacock", "gIAcGTjKKr0KOHL5s4O36roJ8p7"]
]

/** A row of logos: Seerr's type for it, what its ids start with, what it holds, and where their titles are. */
const rows = {
  studios: { type: SliderType.studios, prefix: "studio", made: studios, path: madeBy(`${moviesPath}/studio`) },
  networks: { type: SliderType.networks, prefix: "network", made: networks, path: madeBy(`${seriesPath}/network`) }
} as const
type Row = typeof rows[keyof typeof rows]

const enabled = (sliders: ReadonlyArray<SeerrSlider>, row: Row) =>
  sliders.some((slider) => slider.type === row.type && slider.enabled !== false)

const logosOf = (sliders: ReadonlyArray<SeerrSlider>, row: Row): ReadonlyArray<SeerrLogo> =>
  enabled(sliders, row)
    ? row.made.map(([tmdbId, name, logo]) => ({
      id: `${row.prefix}-${tmdbId}`,
      name,
      logoUrl: `https://image.tmdb.org/t/p/w500/${logo}.png`
    }))
    : []

/** The studios and the networks a home shows: each row's own, or none while it is disabled in Seerr. */
export const shownLogos = (sliders: ReadonlyArray<SeerrSlider>) => ({
  studios: logosOf(sliders, rows.studios),
  networks: logosOf(sliders, rows.networks)
})

/** Where the titles of a studio or a network shown are, by its id; none for any other id. */
export const logoTitles = (sliders: ReadonlyArray<SeerrSlider>, id: string): ListedRow | undefined => {
  for (const row of Object.values(rows)) {
    const made = enabled(sliders, row) ? row.made.find(([tmdbId]) => `${row.prefix}-${tmdbId}` === id) : undefined
    const path = made && row.path(String(made[0]))
    if (made !== undefined && path !== undefined) return { id, name: made[1], path }
  }
  return undefined
}
