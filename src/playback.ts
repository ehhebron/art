/**
 * Playback timing for a polled "now playing" source (Spotify): where the song
 * is between polls, and a poller that checks every few seconds and also right
 * as the song should end, so the next song is picked up within a fraction of
 * a second instead of up to a whole interval late.
 *
 * Kept free of Spotify and DOM specifics so the timing can be tested on its own.
 */

/** What the timing needs to know about the playing song. */
export type Playback = {
  durationMs: number
  /** playback position when this was fetched */
  progressMs: number
  playing: boolean
  /** performance.now() when fetched, to extrapolate the position between polls */
  fetchedAt: number
}

/** How often to ask what's playing. */
export const POLL_MS = 2500
/** Ask again this soon after the song should have ended, until the next one is reported. */
export const END_POLL_MS = 400
/** …but only this long past the end before going back to the usual pace (it may have stopped). */
export const END_GRACE_MS = 4000
/** The player takes a moment to switch tracks: first check this long after the song should end. */
export const END_SLACK_MS = 150
/** pollSoon asks at most this often. */
const SOON_MIN_GAP_MS = 1000

/** Where playback is now, extrapolated from the last poll. */
export function positionMs(np: Playback, now = performance.now()) {
  return np.playing ? Math.min(np.durationMs, np.progressMs + (now - np.fetchedAt)) : np.progressMs
}

/**
 * How long to wait before the next check, and the updated `endSince`: when we
 * started checking quickly because the song should have ended (0: not).
 */
export function nextPollDelay(np: Playback | null, now: number, endSince: number) {
  const toEnd = np?.playing ? np.durationMs - positionMs(np, now) : Infinity
  if (toEnd > 0) return { delay: Math.min(POLL_MS, toEnd + END_SLACK_MS), endSince: 0 }
  // Still reported at its end: keep asking quickly for a little while.
  const since = endSince || now
  return { delay: now - since < END_GRACE_MS ? END_POLL_MS : POLL_MS, endSince: since }
}

/**
 * Keep calling `fetchNow`, handing each result to `onResult`. Checks never
 * overlap: one asked for mid-check runs right after it.
 */
export function startPlaybackPoller<T extends Playback>(
  fetchNow: () => Promise<T | null>,
  onResult: (np: T | null) => void,
  onError: (e: Error) => void,
) {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight = false
  /** asked to check again while a check was already running */
  let again = false
  let endSince = 0
  let last: T | null = null
  let lastSoon = -Infinity

  const schedule = () => {
    const next = nextPollDelay(last, performance.now(), endSince)
    endSince = next.endSince
    timer = setTimeout(() => void poll(), next.delay)
  }

  const poll = async () => {
    if (inFlight) {
      again = true
      return
    }
    clearTimeout(timer)
    inFlight = true
    try {
      last = await fetchNow()
      if (!stopped) onResult(last)
    } catch (e) {
      if (!stopped) onError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      inFlight = false
    }
    if (stopped) return
    if (again) {
      again = false
      void poll()
    } else schedule()
  }

  void poll()
  return {
    /** Check now rather than at the next scheduled time (at most once a second). */
    pollSoon() {
      const t = performance.now()
      if (stopped || t - lastSoon < SOON_MIN_GAP_MS) return
      lastSoon = t
      void poll()
    },
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}
