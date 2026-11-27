# ASCII Song Visualizer

ASCII art that reacts to music in real time.

```sh
pnpm install
pnpm dev
```

Drop an audio file on the page, capture a browser tab's audio (e.g. Spotify in Chrome), or use the mic.
Space plays/pauses.

Every song grows its own species of flower: tempo sets the petal count, treble/bass
balance sets the colour, loud/quiet swings set the petal shape, hi-hats set the texture.
Over the course of the song that flower grows into a bouquet. The flower opens when the
song first lifts (the band kicking in, a chorus), and each lift after that opens another:
a loose bunch of six different wildflowers out of twelve (poppy, cosmos, starflower,
black-eyed Susan, cornflower, buttercup, lavender, lupine, bluebells, dandelion clock,
clover, Queen Anne's lace), at varied heights with room between them, in soft colours
close to the song's own (the ones with a colour of their own keep it, toned down), tied
with a ribbon. Only the song's flower dances to the music; the wildflowers just sway.
With Spotify connected and synced lyrics found, the blooms follow the song's structure
instead: the song's flower opens on the first word sung, and wildflowers open as each
chorus (found from its repeated lines) or new section begins, with the big drop on the
last chorus; buds are timed to be ready right on the first word. Otherwise, with tab
audio the next flower waits as a bud and opens on the hit; with a dropped file
the whole song is measured first (cue times are logged to the console). Quiet sections
half-close the flowers.

Partway through the song the bouquet lifts off: the ground sinks away below while the
bouquet floats upward with its roots dangling, and words that fall from it drop away
beneath you. The ground rises back to meet the next song. Flowers are shaded as 3D forms
lit from the sun's side (upper right), and cast a shadow on the grass while grounded.

The sky streams slowly downward, stars in three depth layers and drifting clouds, as if
the camera is rising: faster when the song is loud, rushing (with streaking stars) on the
big drop. Around it: butterflies and bees visit the open flowers and scatter on big hits; roots grow
down through the soil and branch with the bass; the sky's colour moves from dawn through
golden hour to dusk over the song (when the app knows the song's length, i.e. a file or
Spotify); and on the song's biggest drop the scene zooms in and every flower flares.

With tab audio, a short silence between songs (as when Spotify moves to the next track)
ends that song's bouquet and starts the next from a seed.
When a song ends its flower moves into a memory garden along the ground, labelled
with the track name, so a playlist leaves a row of flowers behind.

## Lyrics (Spotify)

Click **Connect Spotify** to log in once. While a song plays on your Spotify account, the
app fetches its time-stamped lyrics from [LRCLIB](https://lrclib.net) and the scene follows
them: lines about the sun bring up a sun, rain brings rain, flying brings birds, love brings
hearts, the moon rises and stays once it's mentioned (like the sun), night brings more stars, fields make the grass grow tall with wildflowers, fire brings
embers. Each word drops from the bouquet the moment it's sung and settles in the grass,
so by the end of the song the ground is covered in its words. The line also shows faintly at the
top (**L** hides it). Songs with word-by-word timing on LRCLIB drop words exactly; others
have their word times estimated within each line. Remembered flowers
are labelled with the real song title.

Needs a Spotify app's client ID in `.env.local`:

```
VITE_SPOTIFY_CLIENT_ID=your-client-id
```

with `http://127.0.0.1:5173/callback` as its Redirect URI. Open the app at
http://127.0.0.1:5173 (Spotify doesn't accept `localhost`).

## Dancing to a song (My Elixir)

"My Elixir" by Sons of Raphael has its own hand-made routine (`src/routines/myElixir.ts`):
the whole bouquet dances dreamily on every beat, at half or quarter speed against the
song's rush. Verses ripple across the bouquet like wind through a field, choruses move in
unison, and at the peak the bouquet lifts off and spirals. Each wildflower moves in its
own way: bluebells ring, lavender and lupine bend like kelp, poppies breathe out of step,
Queen Anne's lace turns like a parasol, and the dandelion lets seeds float away.

Spotify doesn't share its audio, so the song needs a **beat map**, recorded once:

1. Connect Spotify, play the song in the Spotify web player, and **Capture tab audio** (that tab).
2. Press **R** (or **Record beat map**) and let the whole song play. Keep this tab visible.
3. It stops on its own at the end and saves the map: in this browser, and as
   `beatmaps/<song>.json` while running `pnpm dev` (restart dev to bundle it).

After that the routine plays from Spotify alone, no tab audio needed.

- **M** marks a favourite moment (the bouquet freezes mid-move and glows there); **Shift+M** removes the nearest mark.
- **[** / **]** move the dance 15 ms earlier / later if it isn't quite in sync with what you hear.

### The violin grows vines

The beat-map recording also listens for violin: sustained, steady, bright tones (counting
less while words are sung, so the voice isn't mistaken for it). Every violin phrase grows a
vine out of the bouquet's base that rises and curls into a scroll, like a violin's head,
growing for as long as the phrase lasts, with a blossom opening at its tip once a bar.

Hearing a violin in a full mix is a guess, so you can show it instead: **hold V** while the
violin plays (the vine grows as you hold). Once you've held V for a song, your stretches
replace the guesses. **Shift+V** forgets them and goes back to listening. This works with
or without a beat map.

## 3D bouquet

Press **3** (or **3D bouquet**) to switch to a real 3D bouquet drawn in ASCII on a black
stage: a rose for the song's flower, its wildflowers built in 3D around it (cupped poppies,
lupine spikes, a dandelion clock, bluebells…) and a vase. Each frame is rendered tiny, one
pixel per character, and every pixel becomes a character by how much light it catches,
coloured by the surface (warm key light, cool violet rim). It opens close on a single rose;
as the wildflowers open the camera pulls back and the vase rises beneath them. The camera
circles the whole time (a full turn every 16 bars with a beat map, held still during
freezes), the My Elixir moves play in 3D, and violin vines wind up round the vase.
Everything draws in the same dense letters; each kind of flower has its own strong colour,
and flowers further back fade, so they stay distinct.
The camera frames the bouquet to fit the window; **-** zooms out and **=** zooms in from there.
As each wildflower opens, the camera swings round to its side so it isn't hidden behind
another. The whole bouquet, vase included, moves as one with the song's flower (rocking,
nodding, bobbing and twisting from the base of the vase), and the view moves with it: it
leans toward the rose, rises and falls with the bob, and tilts part of the way with the
rock. The vase is painted (cream stripes, a gold band, a lilac and a coral flower) so you
can see it turn.

## Files

- `src/garden.ts` – the scene: flower → bouquet progression, plus the memory garden
- `src/flowers.ts` – the flower heads (radial kinds, spikes, bluebells, dandelion, clover, lace) and their 3D shading
- `src/species.ts` – song measurements → what the flower looks like
- `src/beatmap.ts` – records a song's beat map against Spotify's clock; finds tempo, beats, bars, sections, hits
- `src/dance.ts` – the dance engine: moves on the beat grid, follow-through, freezes, ripples
- `src/routines/myElixir.ts` – the routine for "My Elixir"
- `src/vines.ts` – violin vines and their blossoms
- `src/bouquet3d/` – the 3D bouquet: flower shapes (`shapes.ts`) and the scene, camera and ASCII conversion (`index.ts`)
- `src/choreo.ts` – finds a song's lifts and turns them into flower cues
- `src/lyricChoreo.ts` – finds choruses and sections in the lyrics and turns them into flower cues
- `src/spotify.ts` – Spotify login (PKCE, no secret) and "now playing"
- `src/lyrics.ts` – synced lyrics from LRCLIB
- `src/imagery.ts` – lyric words → scene effects
- `src/sky.ts` – sun, moon, birds, rain, the lyric line, sky colour over the song
- `src/visitors.ts` – butterflies and bees
- `src/roots.ts` – roots that branch with the bass
- `src/fingerprint.ts` – measures a song (whole file up front, or live audio over ~12 s)
- `src/analyze.ts` – audio features (bass/mid/treble, beats)
- `src/ascii.ts` – shared types and helpers
- `src/App.tsx` – audio sources, render loop, UI
