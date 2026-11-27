/**
 * Spotify "now playing": log in once (Authorization Code + PKCE, so no client
 * secret is needed or stored), then ask which track is playing and where.
 * Tokens are kept in this browser's localStorage.
 */

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID ?? ''
/** Must match the Redirect URI registered on the Spotify app exactly. */
const REDIRECT_URI = 'http://127.0.0.1:5173/callback'
const SCOPES = 'user-read-currently-playing user-read-playback-state'
const TOKEN_KEY = 'spotify-token'
const VERIFIER_KEY = 'spotify-verifier'
const STATE_KEY = 'spotify-state'

type Token = { access: string; refresh: string; expiresAt: number }

export type NowPlaying = {
  id: string
  title: string
  /** all artists, comma-separated */
  artist: string
  /** first-listed artist, for lyric lookups */
  mainArtist: string
  album: string
  durationMs: number
  /** playback position when this was fetched */
  progressMs: number
  playing: boolean
  /** performance.now() when fetched, to extrapolate the position between polls */
  fetchedAt: number
}

export const spotifyConfigured = () => CLIENT_ID !== ''

function loadToken(): Token | null {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null')
  } catch {
    return null
  }
}

function saveToken(t: { access_token: string; refresh_token?: string; expires_in: number }) {
  const prev = loadToken()
  const token: Token = {
    access: t.access_token,
    refresh: t.refresh_token ?? prev?.refresh ?? '',
    expiresAt: Date.now() + (t.expires_in - 60) * 1000,
  }
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token))
  return token
}

export const isLoggedIn = () => loadToken() !== null

export function logout() {
  localStorage.removeItem(TOKEN_KEY)
}

function randomString(len: number) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  return Array.from(bytes, (b) => chars[b % chars.length]).join('')
}

/** Go to Spotify's login page; it comes back to /callback. */
export async function login() {
  const verifier = randomString(64)
  const state = randomString(16)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  sessionStorage.setItem(VERIFIER_KEY, verifier)
  sessionStorage.setItem(STATE_KEY, state)
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPES,
    state,
  })
  location.assign(`https://accounts.spotify.com/authorize?${params}`)
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  })
  if (!res.ok) throw new Error(`Spotify token request failed (${res.status})`)
  return saveToken(await res.json())
}

/**
 * Call once on startup. Sends a "localhost" visit to 127.0.0.1 (Spotify only
 * accepts that), and finishes the login if we're back from Spotify on /callback.
 * Returns an error message if the login failed.
 */
export async function handleRedirect(): Promise<string | null> {
  if (location.hostname === 'localhost') {
    location.replace(location.href.replace('//localhost', '//127.0.0.1'))
    return null
  }
  if (location.pathname !== '/callback') return null
  const q = new URLSearchParams(location.search)
  history.replaceState(null, '', '/')
  const code = q.get('code')
  if (q.get('error') || !code) return `Spotify login was cancelled (${q.get('error') ?? 'no code'}).`
  if (q.get('state') !== sessionStorage.getItem(STATE_KEY)) return 'Spotify login failed (state mismatch).'
  try {
    await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: sessionStorage.getItem(VERIFIER_KEY) ?? '',
    })
    return null
  } catch (e) {
    return (e as Error).message
  } finally {
    sessionStorage.removeItem(VERIFIER_KEY)
    sessionStorage.removeItem(STATE_KEY)
  }
}

async function accessToken(): Promise<string | null> {
  const t = loadToken()
  if (!t) return null
  if (Date.now() < t.expiresAt) return t.access
  try {
    return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh })).access
  } catch {
    logout() // refresh token revoked or expired: need to log in again
    return null
  }
}

type Item = {
  id: string
  name: string
  duration_ms: number
  artists: { name: string }[]
  album: { name: string }
}

/**
 * What's playing on the user's Spotify right now, or null if nothing (or not a
 * song, e.g. a podcast). Throws if logged out.
 */
export async function nowPlaying(): Promise<NowPlaying | null> {
  const token = await accessToken()
  if (!token) throw new Error('Not logged in to Spotify.')
  const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
    headers: { Authorization: `Bearer ${token}` },
  })
  const fetchedAt = performance.now()
  if (res.status === 204) return null
  if (res.status === 401) {
    logout()
    throw new Error('Spotify login expired.')
  }
  if (!res.ok) throw new Error(`Spotify request failed (${res.status})`)
  const data: { item: Item | null; progress_ms: number | null; is_playing: boolean } = await res.json()
  const item = data.item
  if (!item || !item.artists) return null
  return {
    id: item.id,
    title: item.name,
    artist: item.artists.map((a) => a.name).join(', '),
    mainArtist: item.artists[0]?.name ?? '',
    album: item.album.name,
    durationMs: item.duration_ms,
    progressMs: data.progress_ms ?? 0,
    playing: data.is_playing,
    fetchedAt,
  }
}

/** Where playback is now, extrapolated from the last poll. */
export function positionMs(np: NowPlaying, now = performance.now()) {
  return np.playing ? Math.min(np.durationMs, np.progressMs + (now - np.fetchedAt)) : np.progressMs
}
