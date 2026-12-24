import { test } from "node:test"
import assert from "node:assert/strict"
import { analyze, position, sampleRate, squares, tapError } from "../src/lib/rhythm.ts"

function close(actual: number, expected: number, tolerance = 0.01) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≈ ${expected}`)
}

test("устойчивый пульс после тишины, слабые промежуточные пики и дробный BPM", () => {
  for (const bpm of [92, 113.5, 128, 150]) {
    const data = new Float32Array(sampleRate * 95)
    const period = 60 / bpm
    for (let i = 0; i < 95 / period; i++) {
      const at = 1.23 + i * period
      data[Math.round(at * sampleRate)] = i % 32 === 0 ? 1 : 0.5
      data[Math.round((at + period / 2) * sampleRate)] = 0.08
    }
    const { grid, weak } = analyze(data)
    assert.equal(weak, false)
    close(grid.bpm, bpm)
    close(grid.first, 1.23)
    close(grid.first + 128 * 60 / grid.bpm, 1.23 + 128 * period, 0.02)
  }
})

test("нет уверенной оценки для тишины или короткого файла", () => {
  for (const data of [new Float32Array(sampleRate * 8), new Float32Array([1, 0])]) {
    const track = analyze(data)
    assert.equal(track.weak, true)
    assert.ok(track.waveform.every(Number.isFinite))
    assert.equal(track.grid.bpm, 110)
  }
})

const grid = { first: 1.5, bpm: 120 }

test("вступление, восьмёрки, переход квадрата, округление позиции браузером", () => {
  assert.equal(position(1.48, grid).index, -1)
  assert.deepEqual(position(1.5, grid), { index: 0, square: 0, row: 0, count: 1 })
  assert.deepEqual(position(5.499999, grid), { index: 8, square: 0, row: 1, count: 1 })
  assert.deepEqual(position(17.4, grid), { index: 31, square: 0, row: 3, count: 8 })
  assert.deepEqual(position(17.5, grid), { index: 32, square: 1, row: 0, count: 1 })
})

test("метки реагируют на смену уровня и сдвиг сетки", () => {
  const track = analyze(new Float32Array(sampleRate * 51))
  track.levels[0].fill(2, Math.round(17.5 * track.levels[0].length / track.duration))
  const marks = squares(track, grid)
  assert.deepEqual(marks.map(m => m.time), [1.5, 17.5, 33.5, 49.5])
  assert.deepEqual(marks.map(m => m.strong), [false, true, false, false])
  assert.equal(squares(track, { ...grid, first: 5.5 }).some(m => m.strong), false)
})

test("ошибка нажатия считается от ближайшего существующего начала квадрата", () => {
  close(tapError(1.4, grid, 32), -0.1)
  close(tapError(17.6, grid, 32), 0.1)
  close(tapError(31, grid, 32), 13.5)
})
