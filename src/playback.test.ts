import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  END_GRACE_MS,
  END_POLL_MS,
  END_SLACK_MS,
  nextPollDelay,
  POLL_MS,
  positionMs,
  startPlaybackPoller,
  type Playback,
} from './playback.ts'

const song = (progressMs: number, playing = true): Playback => ({
  durationMs: 200_000,
  progressMs,
  playing,
  fetchedAt: 0,
})

test('positionMs extrapolates while playing and stops at the end', () => {
  assert.equal(positionMs(song(1000), 500), 1500)
  assert.equal(positionMs(song(199_900), 500), 200_000)
  assert.equal(positionMs(song(1000, false), 500), 1000)
})

test('nothing playing or paused: the usual pace', () => {
  assert.deepEqual(nextPollDelay(null, 0, 0), { delay: POLL_MS, endSince: 0 })
  assert.deepEqual(nextPollDelay(song(199_999, false), 0, 0), { delay: POLL_MS, endSince: 0 })
})

test('mid-song: the usual pace', () => {
  assert.deepEqual(nextPollDelay(song(10_000), 0, 0), { delay: POLL_MS, endSince: 0 })
})

test('near the end: check just after it should end', () => {
  assert.deepEqual(nextPollDelay(song(199_900), 0, 0), { delay: 100 + END_SLACK_MS, endSince: 0 })
})

test('past the end: check quickly, then fall back after the grace period', () => {
  const first = nextPollDelay(song(200_000), 1000, 0)
  assert.deepEqual(first, { delay: END_POLL_MS, endSince: 1000 })
  assert.deepEqual(nextPollDelay(song(200_000), 1000 + END_GRACE_MS - 1, first.endSince), {
    delay: END_POLL_MS,
    endSince: 1000,
  })
  assert.deepEqual(nextPollDelay(song(200_000), 1000 + END_GRACE_MS, first.endSince), {
    delay: POLL_MS,
    endSince: 1000,
  })
})

test('a new song clears the end mark', () => {
  assert.equal(nextPollDelay(song(0), 5000, 1000).endSince, 0)
})

test('pollSoon during a check runs one more check after it, never two at once', async () => {
  let calls = 0
  let running = 0
  let maxRunning = 0
  let release: () => void = () => {}
  const fetchNow = () => {
    calls++
    running++
    maxRunning = Math.max(maxRunning, running)
    return new Promise<Playback | null>((resolve) => {
      release = () => {
        running--
        resolve(null)
      }
    })
  }
  const poller = startPlaybackPoller(fetchNow, () => {}, assert.fail)
  poller.pollSoon() // mid-check: queued
  release()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(calls, 2)
  release()
  poller.stop()
  assert.equal(maxRunning, 1)
})

test('errors go to onError, and nothing is reported after stop', async () => {
  const errors: string[] = []
  let results = 0
  const poller = startPlaybackPoller(
    () => Promise.reject(new Error('nope')),
    () => results++,
    (e) => errors.push(e.message),
  )
  await new Promise((r) => setTimeout(r, 0))
  poller.stop()
  assert.deepEqual(errors, ['nope'])
  assert.equal(results, 0)
})
