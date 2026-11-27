/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Spotify app client ID (from .env.local), for "now playing" + lyrics */
  readonly VITE_SPOTIFY_CLIENT_ID?: string
}
