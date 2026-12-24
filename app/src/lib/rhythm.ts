// Fixed-tempo dance tracks. The grid is a prediction, including its 32-beat phase.
export type Grid = { bpm: number; first: number }
export type Rhythm = {
  grid: Grid
  weak: boolean
  duration: number
  levels: Float32Array[]
  waveform: number[]
}

const fps = 200
export const sampleRate = 12000
const frame = sampleRate / fps
const mod = (x: number, n: number) => ((x % n) + n) % n

// Keep low-frequency attacks separate from cymbals and vocals. Compress levels
// before taking positive differences so a quiet verse still contributes peaks.
function features(samples: Float32Array) {
  const size = Math.floor(samples.length / frame)
  const levels = Array.from({ length: 3 }, () => new Float32Array(size))
  const onset = new Float32Array(size)
  let bass = 0, mid = 0
  for (let i = 0; i < size; i++) {
    let a = 0, b = 0, c = 0
    for (let j = i * frame; j < (i + 1) * frame; j++) {
      const x = samples[j]
      bass += 0.075 * (x - bass)
      mid += 0.55 * (x - mid)
      a += bass * bass
      b += (mid - bass) ** 2
      c += (x - mid) ** 2
    }
    levels[0][i] = Math.log1p(100 * Math.sqrt(a / frame))
    levels[1][i] = Math.log1p(100 * Math.sqrt(b / frame))
    levels[2][i] = Math.log1p(100 * Math.sqrt(c / frame))
    for (const band of levels) onset[i] += Math.max(0, band[i] - (band[i - 2] ?? 0))
  }
  return { levels, onset }
}

type Peak = { at: number; weight: number }

function attacks(onset: Float32Array) {
  const peaks: Peak[] = []
  let average = 0
  for (let i = 0; i < onset.length; i++) {
    const value = onset[i]
    average += (value - average) * 0.035
    if (value < 0.15 || value < average * 1.6 || value < onset[i - 1] || value <= onset[i + 1]) continue
    const prev = peaks.at(-1)
    if (prev && i - prev.at < 7) {
      if (value <= prev.weight) continue
      peaks.pop()
    }
    peaks.push({ at: i, weight: value })
  }
  return peaks
}

// Fold attacks onto one beat. A stable tempo aligns peaks across the whole
// file. Normalizing by sqrt(period) penalizes both missed and extra beats.
function findPulse(peaks: Peak[], seconds: number) {
  if (peaks.length < 6) return { bpm: 110, phase: 0, weak: true }
  // Bound the search cost for long recordings, keeping the complete timeline.
  const stride = Math.ceil(peaks.length / 5000)
  if (stride > 1) {
    // Use blocks so sampling doesn't consistently skip every other beat.
    peaks = peaks.filter((_, i) => Math.floor(i / 100) % stride === 0)
  }
  let score = 0, bpm = 110, phase = 0
  const bins = new Float64Array(180)
  function check(tempo: number) {
    const period = 60 * fps / tempo
    const n = Math.round(period)
    bins.fill(0)
    for (const peak of peaks) bins[Math.round((peak.at % period) * n / period) % n] += peak.weight
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (let j = -5; j <= 5; j++) sum += bins[(i + j + n) % n] * (1 - Math.abs(j) / 6)
      const strength = sum * Math.sqrt(period)
      if (strength > score) {
        score = strength
        phase = i / n
        bpm = tempo
      }
    }
  }
  // Limit phase drift between adjacent candidates on long tracks.
  const step = Math.max(0.005, Math.min(0.1, 4 / seconds))
  for (let t = 70; t <= 170 + step / 2; t += step) check(t)
  const center = bpm
  for (let i = -20; i <= 20; i++) check(center + step * i / 20)
  // Snap small quantization errors if rounding changes the end by < 10 ms.
  const rounded = Math.round(bpm * 100) / 100
  bpm = Math.abs(bpm - rounded) * seconds / bpm < 0.01 ? rounded : Math.round(bpm * 1000) / 1000
  const period = 60 / bpm
  const total = peaks.reduce((s, p) => s + p.weight, 0)
  const weak = score < total * Math.sqrt(period * fps) * 0.12
  return { bpm, phase: phase * period, weak }
}

// Difference in average band levels over four beats before and after a boundary.
function change(levels: Float32Array[], time: number, beat: number) {
  const at = Math.round(time * fps)
  const width = Math.round(4 * beat * fps)
  if (at < width || at + width > levels[0].length) return 0
  let sum = 0
  for (const band of levels) {
    let diff = 0
    for (let i = 0; i < width; i++) diff += band[at + i] - band[at - i - 1]
    sum += Math.abs(diff) / width
  }
  return sum
}

export function analyze(samples: Float32Array): Rhythm {
  const duration = samples.length / sampleRate
  const { levels, onset } = features(samples)
  const peaks = attacks(onset)
  const pulse = findPulse(peaks, duration)
  const beat = 60 / pulse.bpm
  const start = (peaks[0]?.at ?? 0) / fps
  const phase = pulse.phase + Math.round((start - pulse.phase) / beat) * beat
  const base = phase < -0.02 ? phase + beat : Math.max(0, phase)
  const scores = new Float64Array(32)
  for (let i = 0; base + i * beat < duration; i++) {
    const t = base + i * beat
    const frameIndex = Math.round(t * fps)
    let accent = 0
    for (let j = -4; j <= 4; j++) accent = Math.max(accent, onset[frameIndex + j] ?? 0)
    scores[i % 32] += accent * 0.15 + change(levels, t, beat)
  }
  // The opening attack is a useful tie-breaker in repetitive music.
  scores[0] += 1
  const offset = scores.indexOf(Math.max(...scores))
  const grid = pulse.weak ? { bpm: 110, first: start } : { bpm: pulse.bpm, first: base + offset * beat }
  const waveform = Array.from({ length: 240 }, (_, i) => {
    let peak = 0
    for (let j = Math.floor(i * onset.length / 240); j < (i + 1) * onset.length / 240; j++) {
      peak = Math.max(peak, levels[0][j] + levels[1][j] + levels[2][j])
    }
    return peak
  })
  return { grid, weak: pulse.weak, duration, levels, waveform }
}

export function position(time: number, grid: Grid) {
  const index = Math.floor((time - grid.first) * grid.bpm / 60 + 1e-4)
  return { index, square: Math.floor(index / 32), row: Math.floor(mod(index, 32) / 8), count: mod(index, 8) + 1 }
}

export function squares(track: Rhythm, grid: Grid) {
  const beat = 60 / grid.bpm
  const items = []
  for (let t = grid.first; t < track.duration; t += 32 * beat) {
    items.push({ time: t, change: change(track.levels, t, beat) })
  }
  const max = Math.max(0, ...items.map(item => item.change))
  return items.map(item => ({ ...item, strong: item.change >= Math.max(0.65, max * 0.55) }))
}

export function tapError(time: number, grid: Grid, duration: number) {
  const length = 32 * 60 / grid.bpm
  const last = Math.ceil((duration - grid.first) / length) - 1
  const nearest = Math.min(last, Math.max(0, Math.round((time - grid.first) / length)))
  return time - (grid.first + nearest * length)
}
