import { useEffect, useRef, useState } from 'react'
import { skyColors } from './sky'
import { companionPalette, layoutRows, makeGarden, type Garden, memoryPalette, RIBBON, type Pacing } from './garden'
import { analyze, createAnalyzerState, readAnalyser } from './analyze'
import { canvasToHtml, fmtTime } from './ascii'
import { choreograph, describeChoreo, type Choreo } from './choreo'
import { choreographLyrics } from './lyricChoreo'
import { addFrame, createPrint, fingerprintBuffer, pacingOf, statsOf, type Print } from './fingerprint'
import { makeImagery } from './imagery'
import { fetchLyrics, lineAt, type LyricLine } from './lyrics'
import {
  handleRedirect,
  isLoggedIn,
  login,
  logout,
  nowPlaying,
  spotifyConfigured,
  type NowPlaying,
} from './spotify'
import { positionMs, startPlaybackPoller } from './playback'
import {
  buildMap,
  describeMap,
  heldPhrases,
  loadMap,
  makeRecorder,
  pendingHeld,
  pendingMarks,
  saveMap,
  setPendingHeld,
  setPendingMarks,
  violinPhrases,
  type BeatMap,
  type Phrase,
  type Recorder,
} from './beatmap'
import { isMyElixir, myElixir } from './routines/myElixir'
import { BOUQUET_SIZE, bouquetColors, memoryColors, speciesColors, speciesFrom, type Species } from './species'
import type { Bouquet3D } from './bouquet3d'
import './App.css'

type Audio = { ctx: AudioContext; analyser: AnalyserNode }
type Mic = { stream: MediaStream; src: MediaStreamAudioSourceNode; rec: AnalyserNode; tonal: AnalyserNode }

const LIVE_LABELS = ['Microphone', 'Tab audio']
/** Live audio has no file to measure up front: its species settles over this many seconds. */
const LIVE_SETTLE_SECONDS = 12

/** Live audio quieter than this counts as silence. */
const SILENT_ENERGY = 0.02
/** Captured tab audio: this much silence after a song means the player moved on to the next one. */
const TRACK_GAP = 1.2
/** …as long as the song had at least this much sound, so quiet breaks inside a song don't count. */
const MIN_TRACK = 30
/** Captured tab audio going quiet this long while Spotify is connected: ask whether the song changed. */
const QUIET_CHECK_SECONDS = 0.25
/** Hide the lyric line this long after it started (instrumental stretches). */
const LYRIC_SHOW_SECONDS = 8
/** Lyrics failed to load: try once more after this long (most failures are a passing blip). */
const LYRIC_RETRY_MS = 3000

/** Nudging the beat map's sync with [ and ] moves it this much. */
const NUDGE_MS = 15

/** The hand-made routine for a song, if there is one and it has a beat map. */
function routineFor(np: NowPlaying, map: BeatMap | null) {
  return map && isMyElixir(np.title, np.artist) ? myElixir(map) : null
}

/** A Spotify song's lyrics, and the bloom plan made from them (null: follow the loudness). */
type Lyrics = { id: string; lines: LyricLine[] | null; choreo: Choreo | null }

/** A dropped file, measured up front. */
type FileSong = { species: Species; pacing: Pacing; choreo: Choreo }

type LivePrint = {
  print: Print
  locked: boolean
  lastUpdate: number
  /** tab audio (a player going through songs) rather than the mic */
  tab: boolean
  /** which song this is since capture started, for memory labels */
  track: number
  silentFor: number
  soundFor: number
}
const newLive = (tab: boolean, track = 1): LivePrint => ({
  print: createPrint(),
  locked: false,
  lastUpdate: 0,
  tab,
  track,
  silentFor: 0,
  soundFor: 0,
})

/** Move the garden's current flower to the memory row and give it its colours. */
function retireSong(garden: Garden, pre: HTMLPreElement | null, name: string) {
  const memory = garden.retire(name)
  if (memory && pre) {
    const pal = memoryPalette(memory.slot)
    const c = memoryColors(memory.species)
    pre.style.setProperty(`--c${pal.petal}`, c.petal)
    pre.style.setProperty(`--c${pal.inner}`, c.inner)
  }
}

function App() {
  const [trackName, setTrackName] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [garden] = useState(makeGarden)
  const [imagery] = useState(makeImagery)
  const [spotifyOn, setSpotifyOn] = useState(() => spotifyConfigured() && isLoggedIn())
  const [now, setNow] = useState<NowPlaying | null>(null)
  const [lyricStatus, setLyricStatus] = useState<'loading' | 'chorus' | 'found' | 'none' | 'error' | null>(null)
  /** the last Spotify check failed (cleared by the next one that succeeds) */
  const [spotifyError, setSpotifyError] = useState(false)
  /** how far a beat-map recording has got, shown but not announced (it changes every second) */
  const [recProgress, setRecProgress] = useState<string | null>(null)
  const [showLyrics, setShowLyrics] = useState(true)
  /** what the dance / beat map is doing, and a short-lived note (marks, sync nudges) */
  const [danceStatus, setDanceStatus] = useState<string | null>(null)
  const [danceNote, setDanceNote] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  const [mode3d, setMode3d] = useState(false)

  const stageRef = useRef<HTMLDivElement>(null)
  const preRef = useRef<HTMLPreElement>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const audioElRef = useRef<HTMLAudioElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const audioRef = useRef<Audio | null>(null)
  const elSrcRef = useRef<MediaElementAudioSourceNode | null>(null)
  const micRef = useRef<Mic | null>(null)
  const urlRef = useRef<string | null>(null)
  const sizeRef = useRef({ cols: 80, rows: 30, aspect: 0.6, cellW: 7.8, cellH: 13 })
  const canvas3dRef = useRef<HTMLCanvasElement>(null)
  /** the 3D bouquet (loaded the first time 3D mode is turned on) */
  const b3dRef = useRef<Bouquet3D | null>(null)
  const mode3dRef = useRef(false)
  const trackNameRef = useRef<string | null>(null)
  const livePrintRef = useRef<LivePrint | null>(null)
  const fileSongRef = useRef<FileSong | null>(null)
  const loadTokenRef = useRef(0)
  const nowRef = useRef<NowPlaying | null>(null)
  const lyricsRef = useRef<Lyrics | null>(null)
  const showLyricsRef = useRef(true)
  /** Spotify's playback position, smoothed between polls (seconds) */
  const clockRef = useRef({ id: '', pos: 0 })
  /** the playing Spotify song's beat map, if it has one */
  const mapRef = useRef<BeatMap | null>(null)
  const recorderRef = useRef<Recorder | null>(null)
  const recMetaRef = useRef<{ trackId: string; title: string; artist: string; durationMs: number } | null>(null)
  const noteTimerRef = useRef(0)
  /** V held down since this song time (marking violin by hand), or null */
  const holdRef = useRef<number | null>(null)
  const saveTimerRef = useRef(0)
  /** ask Spotify what's playing now, rather than at the next scheduled check */
  const pollSoonRef = useRef<() => void>(() => {})
  /** lets the animation loop, Spotify polling and keys call the component's latest functions */
  const actionsRef = useRef<{
    finish: () => void
    start: () => void
    progress: (covered: number, of: number) => void
    applyMap: (np: NowPlaying, allowDance: boolean) => void
    mark: (remove: boolean) => void
    nudge: (ms: number) => void
    showViolin: (provisional: Phrase | null) => void
    holdViolin: (down: boolean, clear: boolean) => void
    toggle3D: () => Promise<void>
  } | null>(null)

  // Finish a Spotify login if we've just come back from it.
  useEffect(() => {
    void handleRedirect().then((err) => {
      if (err) setError(err)
      else if (spotifyConfigured() && isLoggedIn()) setSpotifyOn(true)
    })
  }, [])

  // While connected, keep asking Spotify what's playing; load lyrics when the song changes.
  useEffect(() => {
    if (!spotifyOn) return
    let stopped = false

    const loadLyrics = async (np: NowPlaying, filePlaying: boolean) => {
      const entry: Lyrics = { id: np.id, lines: null, choreo: null }
      lyricsRef.current = entry
      setLyricStatus('loading')
      const fetchThis = () => fetchLyrics(np.title, np.mainArtist, np.album, np.durationMs / 1000)
      let lines: LyricLine[] | null
      try {
        lines = await fetchThis()
      } catch {
        await new Promise((r) => setTimeout(r, LYRIC_RETRY_MS))
        if (stopped || lyricsRef.current !== entry) return
        lines = await fetchThis() // a second failure is reported by the caller
      }
      if (stopped || lyricsRef.current !== entry) return
      entry.lines = lines
      // Plan the blooms from the song's choruses and sections, timed to the lyrics.
      entry.choreo = lines ? choreographLyrics(lines, np.durationMs / 1000, BOUQUET_SIZE) : null
      setLyricStatus(entry.choreo ? 'chorus' : lines?.length ? 'found' : 'none')
      if (entry.choreo && !filePlaying) {
        garden.setChoreo(entry.choreo)
        console.info(`[bouquet] ${np.title}: blooms from lyrics — ${describeChoreo(entry.choreo)}`)
      }
    }

    const onResult = (np: NowPlaying | null) => {
      const prev = nowRef.current
      nowRef.current = np
      setNow(np)
      setSpotifyError(false)
      if (!np || np.id === lyricsRef.current?.id) return
      // A new song (and no file playing): the previous song's bouquet is done.
      const live = livePrintRef.current
      const filePlaying = !micRef.current && !!audioElRef.current?.src
      if (prev && !filePlaying) {
        retireSong(garden, preRef.current, prev.title)
        if (live?.tab) livePrintRef.current = newLive(true, live.track + 1)
      }
      imagery.reset()
      if (recorderRef.current && recorderRef.current.trackId !== np.id) actionsRef.current?.finish()
      actionsRef.current?.applyMap(np, !filePlaying)
      loadLyrics(np, filePlaying).catch((e: unknown) => {
        if (stopped || lyricsRef.current?.id !== np.id) return
        setLyricStatus('error')
        console.error('[lyrics]', e)
      })
    }

    const poller = startPlaybackPoller(nowPlaying, onResult, (e) => {
      if (!isLoggedIn()) {
        setSpotifyOn(false) // logged out or login expired
        return
      }
      // Usually a passing network blip: say so, and keep polling (the next success clears it).
      setSpotifyError(true)
      console.warn('[spotify]', e)
    })
    pollSoonRef.current = poller.pollSoon
    return () => {
      stopped = true
      poller.stop()
      pollSoonRef.current = () => {}
    }
  }, [spotifyOn, garden, imagery])

  // Fit the character grid to the window.
  useEffect(() => {
    const stage = stageRef.current
    const probe = measureRef.current
    if (!stage || !probe) return
    const ro = new ResizeObserver(() => {
      const box = probe.getBoundingClientRect()
      const cw = box.width / 100
      const chH = box.height
      sizeRef.current = {
        cols: Math.max(10, Math.floor(stage.clientWidth / cw)),
        rows: Math.max(5, Math.floor(stage.clientHeight / chH)),
        aspect: cw / chH,
        cellW: cw,
        cellH: chH,
      }
    })
    ro.observe(stage)
    return () => ro.disconnect()
  }, [])

  // Animation loop.
  useEffect(() => {
    const state = createAnalyzerState()
    let raf = 0
    let last = performance.now()
    let hue = garden.species.hue
    let painted: Species | null = null
    let lineIdx = -1
    /** song position (s) at the last frame, for dropping words as they're sung; -1 = none yet */
    let wordPos = -1
    let wordSong: string | null = null
    let skyKey = ''
    let lastProgress = -1
    /** seconds the captured tab has been quiet, for checking whether Spotify moved on */
    let quietFor = 0
    /** read every frame, so changing the OS setting takes effect right away */
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const tick = (now: number) => {
      const realDt = (now - last) / 1000
      const dt = Math.min(0.1, realDt)
      last = now

      // Spotify's position, smoothed: polls jitter by tens of ms, which would make the dance stutter.
      const npNow = nowRef.current
      const clock = clockRef.current
      if (npNow) {
        const target = positionMs(npNow, now) / 1000
        if (clock.id !== npNow.id || Math.abs(target - clock.pos) > 0.35) {
          clock.id = npNow.id
          clock.pos = target
        } else clock.pos += (npNow.playing ? realDt : 0) + (target - clock.pos) * Math.min(1, realDt * 0.8)
      }

      // Recording a beat map: write down the sound at each moment of Spotify's clock.
      const rec = recorderRef.current
      const mic = micRef.current
      if (rec && npNow && npNow.id === rec.trackId && npNow.playing && mic && audioRef.current) {
        const buf = new Uint8Array(mic.rec.frequencyBinCount)
        mic.rec.getByteFrequencyData(buf)
        const tonal = new Uint8Array(mic.tonal.frequencyBinCount)
        mic.tonal.getByteFrequencyData(tonal)
        rec.add(clock.pos, buf, audioRef.current.ctx.sampleRate, tonal)
        if (Math.floor(rec.covered) !== lastProgress) {
          lastProgress = Math.floor(rec.covered)
          actionsRef.current?.progress(rec.covered, npNow.durationMs / 1000)
        }
        if (clock.pos >= npNow.durationMs / 1000 - 0.4) actionsRef.current?.finish()
      }
      // Holding V: the vine for this stretch of violin grows while it's held.
      if (holdRef.current !== null && npNow) {
        actionsRef.current?.showViolin({ t0: holdRef.current, t1: Math.max(holdRef.current + 0.8, clock.pos + 1.5), s: 0.8 })
      }
      const { cols, rows, aspect, cellW, cellH } = sizeRef.current
      const a = audioRef.current
      readAnalyser(state, a?.analyser ?? null)
      const frame = analyze(
        state,
        a?.ctx.sampleRate ?? 44100,
        now / 1000,
        dt,
        cols,
        rows,
        aspect,
      )

      // Live audio: keep refining the species until it settles.
      const live = livePrintRef.current
      if (live && !live.locked) {
        addFrame(live.print, frame, dt)
        if (frame.t - live.lastUpdate > 1) {
          live.lastUpdate = frame.t
          garden.setSpecies(speciesFrom(statsOf(live.print)))
          live.locked = live.print.seconds >= LIVE_SETTLE_SECONDS
        }
      }
      if (live?.tab) {
        const silent = frame.energy < SILENT_ENERGY
        if (nowRef.current) {
          // Spotify decides song changes (so pausing doesn't end a song); a quiet tab is
          // just a hint the song may have changed, so ask it now.
          quietFor = silent ? quietFor + dt : 0
          if (quietFor >= QUIET_CHECK_SECONDS && quietFor - dt < QUIET_CHECK_SECONDS) pollSoonRef.current()
        } else if (silent) {
          // A gap between songs ends this song's bouquet; the next song starts from a seed.
          live.silentFor += dt
          if (live.silentFor > TRACK_GAP && live.soundFor > MIN_TRACK) {
            retireSong(garden, preRef.current, `track ${live.track}`)
            livePrintRef.current = newLive(true, live.track + 1)
          }
        } else {
          live.silentFor = 0
          live.soundFor += dt
        }
      }

      // Ease towards the species' colour so a newly measured song fades in.
      const hueGap = ((garden.species.hue - hue + 540) % 360) - 180 // shortest way round
      hue = (hue + hueGap * Math.min(1, dt * 1.5) + 360) % 360

      const pre = preRef.current
      if (pre) {
        if (painted !== garden.species) {
          // New species: give its bouquet companions and ribbon their colours.
          painted = garden.species
          const c = bouquetColors(painted)
          c.companions.forEach((cc, i) => {
            const pal = companionPalette(i)
            pre.style.setProperty(`--c${pal.petal}`, cc.petal)
            pre.style.setProperty(`--c${pal.inner}`, cc.inner)
          })
          pre.style.setProperty(`--c${RIBBON}`, c.ribbon)
        }
        // A playing file is choreographed against its own clock.
        const el = audioElRef.current
        const fileTime = !micRef.current && el?.src ? el.currentTime : null

        // Lyrics: follow Spotify's playback position (not while playing a file).
        let lyric: string | null = null
        const np = nowRef.current
        const songLyrics = lyricsRef.current?.id === np?.id ? lyricsRef.current : null
        const lines = songLyrics?.lines
        // With Spotify, the garden follows its (smoothed) clock: routines, lyric blooms, violin vines.
        const songTime = fileTime ?? (np && clock.id === np.id ? clock.pos : null)
        if (np && lines && fileTime === null) {
          const pos = positionMs(np, now) / 1000
          const idx = lineAt(lines, pos)
          if (idx !== lineIdx) {
            lineIdx = idx
            if (idx >= 0) imagery.onLine(lines[idx].text)
          }
          if (idx >= 0 && pos - lines[idx].t < LYRIC_SHOW_SECONDS) {
            if (showLyricsRef.current) lyric = lines[idx].text || null
          }
          // Each word falls from the bouquet as it's sung. After a seek or a long
          // stall, skip the backlog instead of dropping a shower of words.
          if (wordSong !== np.id) {
            wordSong = np.id
            wordPos = -1
          }
          if (wordPos >= 0 && pos >= wordPos && pos - wordPos < 1.5) {
            for (const l of lines) {
              if (l.t > pos) break
              for (const w of l.words) if (w.t > wordPos && w.t <= pos) garden.dropWord(w.text)
            }
          }
          wordPos = pos
        } else {
          lineIdx = -1
          wordPos = -1
        }
        imagery.update(dt)

        // How far through the song we are (file or Spotify): the sky's colour and lift-off follow it.
        const elDur = el && Number.isFinite(el.duration) ? el.duration : 0
        const progress =
          fileTime !== null && elDur > 0
            ? fileTime / elDur
            : np && fileTime === null
              ? positionMs(np, now) / np.durationMs
              : null
        const flat = garden.render(frame, songTime, { imagery: imagery.level, lyric, progress })
        const b3 = mode3dRef.current ? b3dRef.current : null
        const c = speciesColors(hue, frame.phase, frame.beat)
        if (b3) {
          // 3D mode: the garden still keeps time (growth, blooms); the 3D bouquet draws it.
          if (pre.innerHTML) pre.innerHTML = ''
          b3.render({
            cols,
            rows,
            aspect,
            cellW,
            cellH,
            t: frame.t,
            songTime,
            species: garden.species,
            grows: garden.grows,
            openness: garden.openness,
            flare: garden.flare,
            routine: garden.routine,
            violin: garden.violin,
            mid: frame.mid,
            beat: frame.beat,
          })
          const cv = canvas3dRef.current
          const glowPx = reduceMotion.matches ? 2 : 2 + garden.glow * 8 + garden.flare * 10
          if (cv) cv.style.filter = `drop-shadow(0 0 ${glowPx.toFixed(1)}px ${c.glow})`
          const stage = stageRef.current
          if (stage && skyKey !== '3d') {
            skyKey = '3d'
            stage.style.background = '#000'
          }
          raf = requestAnimationFrame(tick)
          return
        }
        pre.innerHTML = canvasToHtml(flat)
        pre.style.setProperty('--petal', c.petal)
        pre.style.setProperty('--petal-inner', c.inner)
        // Reduced motion: a steady glow, and no zoom on the big drop.
        const still = reduceMotion.matches
        const flare = still ? 0 : garden.flare
        const glowPx = still ? 4 : 4 + frame.beat * 10 + flare * 18 + garden.glow * 14
        pre.style.textShadow = `0 0 ${glowPx}px ${c.glow}`

        // The horizon line, as a fraction of the screen height. It sinks as we lift off,
        // so the sky above us darkens towards its top colour.
        const horizon = (layoutRows(rows).groundY + 1 + garden.cam) / rows

        // The big drop: the whole scene zooms in briefly around the bouquet.
        pre.style.transformOrigin = `50% ${Math.round(Math.min(1, horizon) * 70)}%`
        pre.style.transform = flare > 0.01 ? `scale(${(1 + 0.08 * flare).toFixed(4)})` : ''

        const stage = stageRef.current
        // The sky follows the song: dawn → golden hour → dusk over its length.
        const key = progress === null ? 'none' : `${Math.round(progress * 400)}:${Math.round(horizon * 100)}`
        if (stage && key !== skyKey) {
          skyKey = key
          if (progress === null) stage.style.background = ''
          else {
            const sky = skyColors(progress)
            const h = Math.round(horizon * 100)
            stage.style.background = `linear-gradient(to bottom, ${sky.top} 0%, ${sky.horizon} ${h}%, var(--bg) ${h + 3}%)`
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [garden, imagery])

  function setTrack(name: string | null) {
    trackNameRef.current = name
    setTrackName(name)
  }

  /** The current song is over: its flower joins the memory garden. */
  function endSong() {
    const live = livePrintRef.current
    const name = live?.tab
      ? (nowRef.current?.title ?? `track ${live.track}`)
      : (trackNameRef.current ?? 'untitled')
    retireSong(garden, preRef.current, name)
  }

  function ensureAudio(): Audio {
    if (!audioRef.current) {
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.78
      audioRef.current = { ctx, analyser }
    }
    void audioRef.current.ctx.resume()
    return audioRef.current
  }

  function stopMic() {
    livePrintRef.current = null
    const mic = micRef.current
    if (!mic) return
    if (recorderRef.current) finishRecording()
    mic.src.disconnect()
    mic.stream.getTracks().forEach((t) => t.stop())
    micRef.current = null
  }

  function loadFile(file: File) {
    if (!file.type.startsWith('audio/')) {
      setError(`"${file.name}" isn't an audio file.`)
      return
    }
    setError(null)
    const { ctx, analyser } = ensureAudio()
    endSong()
    stopMic()
    const el = audioElRef.current!
    if (!elSrcRef.current) {
      elSrcRef.current = ctx.createMediaElementSource(el)
      elSrcRef.current.connect(analyser)
    }
    analyser.connect(ctx.destination)
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = URL.createObjectURL(file)
    el.src = urlRef.current
    void el.play()
    setTrack(file.name.replace(/\.[^.]+$/, ''))

    // Measure the whole song to pick its flower. Takes a moment; it's still a seed by then.
    const token = ++loadTokenRef.current
    fileSongRef.current = null
    file
      .arrayBuffer()
      .then((buf) => ctx.decodeAudioData(buf))
      .then(fingerprintBuffer)
      .then((print) => {
        if (token !== loadTokenRef.current) return // another song was loaded meanwhile
        const song: FileSong = {
          species: speciesFrom(statsOf(print)),
          pacing: pacingOf(print),
          choreo: choreograph(print, BOUQUET_SIZE),
        }
        fileSongRef.current = song
        applySong(song)
        console.info(`[bouquet] ${file.name}: ${describeChoreo(song.choreo)}`)
      })
      .catch(() => {}) // undecodable: keep the default flower
  }

  /** The file finished: keep its flower, and its species and pacing ready in case it's replayed. */
  function onEnded() {
    endSong()
    if (fileSongRef.current) applySong(fileSongRef.current)
  }

  function applySong(song: FileSong) {
    garden.setSpecies(song.species)
    garden.setPacing(song.pacing)
    garden.setChoreo(song.choreo)
  }

  /** Visualize a live stream (mic or captured tab). It is analyzed but not played back. */
  function startLive(stream: MediaStream, label: string) {
    const { ctx, analyser } = ensureAudio()
    endSong()
    stopMic()
    loadTokenRef.current++
    fileSongRef.current = null
    audioElRef.current?.pause()
    analyser.disconnect() // don't echo live audio through the speakers
    const src = ctx.createMediaStreamSource(stream)
    src.connect(analyser)
    // A second, unsmoothed analyser for recording beat maps: onsets stay sharp.
    const rec = ctx.createAnalyser()
    rec.fftSize = 1024
    rec.smoothingTimeConstant = 0
    src.connect(rec)
    // And a fine-grained one for hearing the violin's harmonics.
    const tonal = ctx.createAnalyser()
    tonal.fftSize = 4096
    tonal.smoothingTimeConstant = 0.5
    src.connect(tonal)
    micRef.current = { stream, src, rec, tonal }
    livePrintRef.current = newLive(label === 'Tab audio')
    setTrack(label)
    setError(null)
    // The browser's "Stop sharing" button ends the track. That's not a song
    // finishing, so the flower isn't kept in the memory garden: it's just cleared.
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      if (micRef.current?.stream !== stream) return
      stopMic()
      garden.retire('', false)
      setTrack(null)
    })
  }

  async function startMic() {
    try {
      ensureAudio() // create the AudioContext while we still have the click gesture
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      startLive(stream, 'Microphone')
    } catch {
      setError('Microphone access was blocked.')
    }
  }

  async function startTabCapture() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError('Tab audio capture needs a desktop Chromium browser (Chrome, Edge, Arc).')
      return
    }
    try {
      ensureAudio()
      // Chrome requires video to be requested; we drop it right away.
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        selfBrowserSurface: 'exclude',
        systemAudio: 'include',
      } as DisplayMediaStreamOptions)
      stream.getVideoTracks().forEach((t) => t.stop())
      if (stream.getAudioTracks().length === 0) {
        setError('No audio shared. Pick a tab and turn on "Share tab audio".')
        return
      }
      startLive(stream, 'Tab audio')
    } catch {
      setError('Tab capture was cancelled.')
    }
  }

  /** The beat map for this Spotify song, if it has one. */
  function mapFor(np: NowPlaying) {
    return mapRef.current?.trackId === np.id ? mapRef.current : null
  }

  /** Where this Spotify song is now (seconds), on the smoothed clock when it's running. */
  function songPos(np: NowPlaying) {
    return clockRef.current.id === np.id ? clockRef.current.pos : positionMs(np) / 1000
  }

  function note(msg: string) {
    setDanceNote(msg)
    clearTimeout(noteTimerRef.current)
    noteTimerRef.current = window.setTimeout(() => setDanceNote(null), 2500)
  }

  /** A Spotify song started: load its beat map and, if it has a routine, start dancing. */
  function applyMap(np: NowPlaying, allowDance: boolean) {
    const map = loadMap(np.id)
    mapRef.current = map
    const routine = allowDance ? routineFor(np, map) : null
    if (routine || garden.routine) garden.setRoutine(routine)
    if (allowDance) showViolin(null)
    else garden.setViolin(null)
    if (routine) {
      setDanceStatus(`dancing to ${np.title} (${map!.bpm} bpm)`)
      console.info(`[dance] ${np.title}: ${describeMap(map!)}`)
    } else if (isMyElixir(np.title, np.artist)) {
      setDanceStatus('no beat map yet: capture tab audio, then press R and let it play through')
    } else setDanceStatus(null)
  }

  /**
   * Give the garden this song's violin phrases (from its map, or held with V
   * before there was one), on the same synced clock as the dance. `provisional`
   * is a stretch being held right now.
   */
  function showViolin(provisional: Phrase | null) {
    const np = nowRef.current
    if (!np) return garden.setViolin(null)
    const map = mapFor(np)
    const off = (map?.offsetMs ?? 0) / 1000
    let phrases = map ? (map.violin ?? []) : heldPhrases(pendingHeld(np.id))
    if (provisional) {
      // While holding, the held stretches replace the guesses (as they will once saved).
      const held = map ? (map.violinHeld ?? []) : pendingHeld(np.id)
      phrases = [...heldPhrases(held), provisional].sort((a, b) => a.t0 - b.t0)
    }
    garden.setViolin(
      phrases.length
        ? {
            phrases: off ? phrases.map((p) => ({ ...p, t0: p.t0 + off, t1: p.t1 + off })) : phrases,
            beats: map ? map.beats.map((b) => b + off) : [],
          }
        : null,
    )
  }

  /** V released: that stretch was violin. Shift+V forgets the held stretches (back to guessing). */
  function holdViolin(down: boolean, clear: boolean) {
    const np = nowRef.current
    if (!np) return
    const map = mapFor(np)
    const pos = songPos(np)
    if (clear) {
      if (map) {
        map.violinHeld = []
        map.violin = violinPhrases(map)
        mapChanged(map)
      } else setPendingHeld(np.id, [])
      showViolin(null)
      note('cleared the violin you marked (back to listening for it)')
      return
    }
    if (down) {
      holdRef.current = pos
      return
    }
    const start = holdRef.current
    holdRef.current = null
    if (start === null) return
    const span: [number, number] = [start, Math.max(pos, start + 0.8)]
    if (pos - start < 0.25) {
      showViolin(null)
      return
    }
    if (map) {
      map.violinHeld = [...(map.violinHeld ?? []), span].sort((a, b) => a[0] - b[0])
      map.violin = violinPhrases(map)
      mapChanged(map)
    } else setPendingHeld(np.id, [...pendingHeld(np.id), span].sort((a, b) => a[0] - b[0]))
    showViolin(null)
    note(`violin ${fmtTime(span[0])}–${fmtTime(span[1])}`)
  }

  /** The beat map changed (a mark, a sync nudge): rebuild the routine and save. */
  function mapChanged(map: BeatMap, delaySave = false) {
    const np = nowRef.current
    if (np?.id === map.trackId) {
      if (garden.routine) garden.setRoutine(routineFor(np, map))
      showViolin(null)
    }
    clearTimeout(saveTimerRef.current)
    if (delaySave) saveTimerRef.current = window.setTimeout(() => void saveMap(map), 800)
    else void saveMap(map)
  }

  function startRecording() {
    const np = nowRef.current
    if (!np) {
      setError('Play the song on Spotify first.')
      return
    }
    if (!micRef.current || trackNameRef.current !== 'Tab audio') {
      setError('Capture the Spotify tab\'s audio first (Capture tab audio), then press R.')
      return
    }
    setError(null)
    recorderRef.current = makeRecorder(np.id, np.durationMs / 1000)
    recMetaRef.current = { trackId: np.id, title: np.title, artist: np.artist, durationMs: np.durationMs }
    setRecording(true)
    setRecProgress(null)
    setDanceStatus(`● recording beat map: let ${np.title} play through (R to stop)`)
  }

  function finishRecording() {
    const rec = recorderRef.current
    const meta = recMetaRef.current
    recorderRef.current = null
    setRecording(false)
    setRecProgress(null)
    if (!rec || !meta) return
    const old = mapRef.current?.trackId === meta.trackId ? mapRef.current : loadMap(meta.trackId)
    const marks = [...(old?.marks ?? []), ...pendingMarks(meta.trackId)]
    const held = [...(old?.violinHeld ?? []), ...pendingHeld(meta.trackId)]
    // When words are being sung (so the voice isn't mistaken for violin).
    const lines = lyricsRef.current?.id === meta.trackId ? (lyricsRef.current.lines ?? []) : []
    const words = lines.flatMap((l) => l.words)
    const sung = words.map((w, i): [number, number] => [w.t, Math.min(w.t + 1, words[i + 1]?.t ?? w.t + 0.6)])
    const map = buildMap(rec, meta, marks, old?.offsetMs ?? 0, sung, held)
    const dur = meta.durationMs / 1000
    if (!map) {
      setDanceStatus(
        `recording too short: heard ${fmtTime(rec.covered)} of ${fmtTime(dur)}. Press R and let the whole song play.`,
      )
      return
    }
    setPendingMarks(meta.trackId, [])
    setPendingHeld(meta.trackId, [])
    console.info(`[beatmap] ${meta.title}: ${describeMap(map)}`)
    const np = nowRef.current
    if (np?.id === meta.trackId) {
      mapRef.current = map
      const routine = routineFor(np, map)
      if (routine) garden.setRoutine(routine)
      showViolin(null)
    }
    const summary = `beat map saved: ${map.bpm} bpm, ${map.sections.length} sections, ${map.violin?.length ?? 0} violin phrases`
    setDanceStatus(summary)
    void saveMap(map).then((toFile) => {
      if (toFile) setDanceStatus(`${summary} (beatmaps/ folder)`)
    })
  }

  /** M: mark this moment as a favourite (Shift+M removes the nearest mark). */
  function mark(remove: boolean) {
    const np = nowRef.current
    if (!np) return
    const t = songPos(np)
    const map = mapFor(np)
    const list = map ? map.marks : pendingMarks(np.id)
    let next: number[]
    if (remove) {
      const near = list.reduce((best, m) => (Math.abs(m - t) < Math.abs(best - t) ? m : best), Infinity)
      if (Math.abs(near - t) > 5) {
        note('no mark nearby to remove')
        return
      }
      next = list.filter((m) => m !== near)
      note(`removed the mark at ${fmtTime(near)}`)
    } else {
      next = [...list, t].sort((a, b) => a - b)
      note(`✿ marked ${fmtTime(t)} (${next.length} marked)`)
    }
    if (map) {
      map.marks = next
      mapChanged(map)
    } else setPendingMarks(np.id, next)
  }

  /** [ and ]: move the dance earlier or later to line up with what you hear. */
  function nudge(ms: number) {
    const map = mapRef.current
    if (!map || nowRef.current?.id !== map.trackId) return
    map.offsetMs += ms
    mapChanged(map, true)
    note(`sync ${map.offsetMs > 0 ? '+' : ''}${map.offsetMs} ms (${ms > 0 ? 'later' : 'earlier'})`)
  }

  async function copyFrame() {
    const text = preRef.current?.textContent ?? ''
    await navigator.clipboard.writeText(text.replace(/[ ]+$/gm, ''))
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  /** Switch between the flat garden and the 3D bouquet (3). */
  async function toggle3D() {
    const on = !mode3dRef.current
    if (on && !b3dRef.current && canvas3dRef.current) {
      try {
        const { makeBouquet3D } = await import('./bouquet3d')
        b3dRef.current = makeBouquet3D(canvas3dRef.current)
      } catch (e) {
        setError(`3D needs WebGL, which isn't available here (${(e as Error).message}).`)
        return
      }
    }
    mode3dRef.current = on
    setMode3d(on)
  }

  function toggleLyrics() {
    showLyricsRef.current = !showLyricsRef.current
    setShowLyrics(showLyricsRef.current)
  }

  function disconnectSpotify() {
    logout()
    setSpotifyOn(false)
    nowRef.current = null
    lyricsRef.current = null
    setNow(null)
    setLyricStatus(null)
    setSpotifyError(false)
    imagery.reset()
    if (!fileSongRef.current) garden.setChoreo(null) // back to following the loudness
  }

  const live = trackName !== null && LIVE_LABELS.includes(trackName)
  const lyricNote = {
    loading: ' · finding lyrics…',
    chorus: ' · blooming with the lyrics',
    found: ' · blooming with the music',
    none: ' · no synced lyrics · blooming with the music',
    error: " · couldn't load lyrics · blooming with the music",
  }[lyricStatus ?? 'found']
  const dance = danceNote ?? danceStatus
  /** problems are announced assertively; everything else politely */
  const alert = error ?? (spotifyOn && spotifyError ? 'Lost touch with Spotify, retrying…' : null)
  const status =
    ((live && now ? `${trackName} · ${now.title} — ${now.artist}${lyricNote}` : trackName) ??
      (now ? `${now.title} — ${now.artist}` : 'No song loaded')) + (dance ? ` · ${dance}` : '')
  const progressNote = recProgress ? ` · ${recProgress}` : ''

  // The animation loop reaches the latest versions of these through a ref.
  useEffect(() => {
    actionsRef.current = {
      finish: finishRecording,
      start: startRecording,
      progress: (covered, of) => setRecProgress(`${fmtTime(covered)} / ${fmtTime(of)}`),
      applyMap,
      mark,
      nudge,
      showViolin,
      holdViolin,
      toggle3D,
    }
  })

  // Space = play/pause, L = show/hide the lyric line, R = record a beat map,
  // M = mark a favourite moment (Shift+M: unmark), [ / ] = dance earlier / later,
  // hold V while the violin plays (Shift+V: forget those and listen for it instead).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'l' || e.key === 'L') toggleLyrics()
      if (e.key === '3') void actionsRef.current?.toggle3D()
      // 3D: - zooms out, = (or +) zooms in.
      if (mode3dRef.current && b3dRef.current && (e.key === '-' || e.key === '=' || e.key === '+')) {
        b3dRef.current.zoomBy(e.key === '-' ? 1.12 : 1 / 1.12)
      }
      const act = actionsRef.current
      if (act && (e.key === 'r' || e.key === 'R')) {
        if (recorderRef.current) act.finish()
        else act.start()
      }
      if (e.key === 'm' || e.key === 'M') act?.mark(e.shiftKey)
      if (e.key === '[') act?.nudge(-NUDGE_MS)
      if (e.key === ']') act?.nudge(NUDGE_MS)
      if ((e.key === 'v' || e.key === 'V') && !e.repeat) act?.holdViolin(true, e.shiftKey)
      // Space on a focused button presses the button; it doesn't play/pause.
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement) && audioElRef.current?.src && !micRef.current) {
        e.preventDefault()
        const el = audioElRef.current
        if (el.paused) void el.play()
        else el.pause()
      }
    }
    // Letting go of V ends a stretch of violin.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'v' || e.key === 'V') actionsRef.current?.holdViolin(false, false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const file = e.dataTransfer.files[0]
        if (file) loadFile(file)
      }}
    >
      <div className="stage" ref={stageRef}>
        <pre className="screen" ref={preRef} aria-label="ASCII visualization" hidden={mode3d} />
        <canvas className="screen3d" ref={canvas3dRef} aria-label="3D ASCII bouquet" hidden={!mode3d} />
        <span className="measure" ref={measureRef} aria-hidden="true">
          {'M'.repeat(100)}
        </span>
        {!trackName && (
          <pre className="hint">{`+------------------------------+
|                              |
|    drop a song anywhere, or  |
|    capture a Spotify tab     |
|                              |
+------------------------------+`}</pre>
        )}
      </div>

      <footer className="bar">
        <button className="btn" onClick={() => fileInputRef.current?.click()}>
          Open song
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) loadFile(file)
            e.target.value = ''
          }}
        />
        <button
          className="btn"
          onClick={startTabCapture}
          title="Play music in another tab (e.g. open.spotify.com), then pick that tab"
        >
          Capture tab audio
        </button>
        <button className="btn" onClick={startMic}>
          Use mic
        </button>
        <button className="btn" onClick={() => void toggle3D()} title="Switch between the flat garden and the 3D bouquet (3)">
          {mode3d ? 'Flat garden' : '3D bouquet'}
        </button>
        {spotifyConfigured() &&
          (spotifyOn ? (
            <>
              {trackName === 'Tab audio' && now && (
                <button
                  className="btn"
                  onClick={() => (recording ? finishRecording() : startRecording())}
                  title="Record this song's beats and sections so the flowers can dance to it (R)"
                >
                  {recording ? 'Stop recording' : 'Record beat map'}
                </button>
              )}
              <button className="btn" onClick={toggleLyrics} title="Show or hide the line being sung (L)">
                {showLyrics ? 'Hide lyrics' : 'Show lyrics'}
              </button>
              <button className="btn" onClick={disconnectSpotify}>
                Disconnect Spotify
              </button>
            </>
          ) : (
            <button
              className="btn"
              onClick={() => void login()}
              title="See what's playing on Spotify, so the scene can follow the lyrics"
            >
              Connect Spotify
            </button>
          ))}
        {/* Both live regions stay mounted so screen readers notice when their text changes. */}
        <span className="track" title={alert ?? status + progressNote}>
          <span role="alert">{alert}</span>
          <span role="status">{alert ? null : status}</span>
          {!alert && progressNote && <span aria-hidden="true">{progressNote}</span>}
        </span>
        <audio ref={audioElRef} onEnded={onEnded} controls hidden={!trackName || live} />
        <button className="btn" onClick={copyFrame}>
          {copied ? 'Copied!' : 'Copy frame'}
        </button>
      </footer>
    </div>
  )
}

export default App
