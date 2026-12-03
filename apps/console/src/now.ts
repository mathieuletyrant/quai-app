import { useEffect, useState } from "react"

/** The time now, read again every `everyMs`: for "4 min ago" and "next try in 58 min" to move on their own. */
export const useNow = (everyMs = 30_000) => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(tick)
  }, [everyMs])
  return now
}
