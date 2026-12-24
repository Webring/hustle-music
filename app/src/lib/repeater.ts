import { useSyncExternalStore } from "react"
import { playSignal, stopSignal } from "./signal"
import { claimAudio, registerAudio } from "./focus"
import { getSettings } from "./settings"
import { idbDel, idbGet, idbSet } from "./idb"
import { MIN_LEN, packRepmus, unpackRepmus, validMarkup, validRange, type Fragment, type Markup } from "./repmus"

// Репитер: отдельный плеер, который крутит фрагмент трека от A до B.
// Перед каждым повтором может звучать Bring the action.
// Работает только со своими файлами: у виджета Яндекс Музыки нет перемотки.

export type RepeaterSource = { kind: "file"; name: string; size?: number; modified?: number }
type Status = "idle" | "playing" | "paused" | "signal"

export type RepeaterState = Markup & {
  source: RepeaterSource | null
  selected?: Fragment
  duration: number
  time: number
  status: Status
  loops: number // сколько раз фрагмент уже повторился
  notice: string
  loading: boolean
  error: boolean
}

type Saved = Markup & { source: RepeaterSource | null }

const KEY = "hustle-player:repeater"
const FILE_KEY = "repeater-file"

class Repeater {
  private audio = new Audio()
  private gen = 0
  private url: string | null = null
  private file: File | null = null
  private loadId = 0
  private listeners = new Set<() => void>()
  private s: Omit<RepeaterState, "time"> = {
    source: null, a: 0, b: 0, fragments: [], notice: "", duration: 0, status: "idle", loops: 0, bta: true, loading: false, error: false,
  }
  private snap: RepeaterState = { ...this.s, time: 0 }

  constructor() {
    registerAudio("repeater", () => this.pause())

    // Проверяем границу часто: timeupdate срабатывает лишь ~4 раза в секунду
    setInterval(() => {
      if (this.s.status !== "playing" || this.audio.paused) return
      if (this.audio.currentTime >= this.s.b - 0.03) this.loop()
      else this.emit()
    }, 30)

    this.restore()
  }

  // ---------- подписка ----------
  subscribe = (fn: () => void) => (this.listeners.add(fn), () => void this.listeners.delete(fn))
  getSnapshot = () => this.snap
  private emit(patch?: Partial<typeof this.s>) {
    if (patch) Object.assign(this.s, patch)
    if (patch?.fragments || patch?.a !== undefined || patch?.b !== undefined) {
      // Совпадающие границы допустимы. Подсвечиваем только выбранную запись.
      const { selected, fragments, a, b } = this.s
      if (!selected || !fragments.includes(selected) || selected.a !== a || selected.b !== b) {
        this.s.selected = fragments.find(f => f.a === a && f.b === b)
      }
    }
    this.snap = { ...this.s, time: this.audio.currentTime || 0 }
    this.listeners.forEach((fn) => fn())
  }

  // ---------- сохранение ----------
  private save() {
    const { source, a, b, bta, fragments } = this.s
    const data: Saved = { source, a, b, bta, fragments }
    try {
      localStorage.setItem(KEY, JSON.stringify(data))
    } catch {
      this.emit({ notice: "Разметка не сохранилась в браузере. Скачайте .repmus." })
    }
  }

  private async restore() {
    let saved: Saved | null = null
    try {
      saved = JSON.parse(localStorage.getItem(KEY) || "null")
    } catch {
      /* нет сохранённого */
    }
    if (!saved) return
    this.s.bta = saved.bta ?? true
    if (!saved.source) return this.emit()
    if (saved.source.kind !== "file") return this.emit() // записи старых версий (не свой файл) пропускаем
    const id = this.loadId
    try {
      const file = await idbGet<File>(FILE_KEY)
      const { name, size, modified } = saved.source
      if (id !== this.loadId || !file || file.name !== name ||
        (size != null && (file.size !== size || file.lastModified !== modified))) return
      await this.open(file, id, { ...saved, fragments: saved.fragments ?? [] }, true)
    } catch {
      if (id === this.loadId) this.emit({ notice: "Не удалось восстановить прошлый трек." })
    }
  }

  private release() {
    this.pause()
    this.audio.onerror = this.audio.onended = this.audio.onseeked = null
    this.audio.removeAttribute("src")
    this.audio.load()
    if (this.url) URL.revokeObjectURL(this.url)
    this.url = null
    this.file = null
  }

  // Проверяем новый трек отдельно. При ошибке старый трек и разметка остаются на месте.
  private async open(file: File, id: number, markup?: Markup, restoring = false) {
    const url = URL.createObjectURL(file)
    const audio = new Audio()
    try {
      await new Promise<void>((resolve, reject) => {
        audio.preload = "metadata"
        audio.onloadedmetadata = () => resolve()
        audio.onerror = () => reject(new Error("Не удалось открыть аудио. Проверьте формат файла."))
        audio.src = url
      })
      if (id !== this.loadId) return
      const duration = audio.duration
      if (!Number.isFinite(duration) || duration <= 0) throw new Error("Не удалось определить длину трека.")
      if (markup && !validMarkup(markup, duration)) {
        if (!restoring) throw new Error("В .repmus есть неверные границы или названия фрагментов.")
        markup = undefined
      }
      const { a, b, fragments, bta } = markup ?? { a: 0, b: duration, fragments: [], bta: this.s.bta }
      audio.currentTime = a
      this.release()
      this.file = file
      this.url = url
      this.audio = audio
      audio.onloadedmetadata = null
      audio.onseeked = () => this.emit()
      audio.onerror = () => this.emit({ error: true, status: "paused" })
      audio.onended = () => { if (this.s.status === "playing") void this.loop() }
      const source: RepeaterSource = { kind: "file", name: file.name, size: file.size, modified: file.lastModified }
      this.emit({ source, a, b, bta, fragments, duration, status: "idle", loops: 0, loading: false, error: false, notice: "" })
      this.save()
    } finally {
      if (this.audio !== audio) URL.revokeObjectURL(url)
    }
  }

  async setFile(input: File) {
    const id = ++this.loadId
    this.emit({ loading: true, notice: "" })
    try {
      const { file, markup } = /\.repmus$/i.test(input.name) ? await unpackRepmus(input) : { file: input, markup: undefined }
      if (id !== this.loadId) return
      await this.open(file, id, markup)
      if (id !== this.loadId) return
      try {
        await idbSet(FILE_KEY, file)
      } catch {
        if (id === this.loadId) this.emit({ notice: "Трек доступен до перезагрузки. Скачайте .repmus, чтобы сохранить его." })
      }
    } catch (e) {
      if (id === this.loadId) this.emit({ loading: false, notice: e instanceof Error ? e.message : "Не удалось открыть файл." })
    }
  }

  async download() {
    if (!this.file) return
    try {
      const archive = await packRepmus(this.file, this.s)
      const link = document.createElement("a")
      link.href = URL.createObjectURL(archive)
      link.download = archive.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch {
      this.emit({ notice: "Не удалось создать файл .repmus." })
    }
  }

  clear() {
    this.loadId++
    this.release()
    this.emit({ source: null, status: "idle", loops: 0, loading: false, error: false, duration: 0,
      a: 0, b: 0, fragments: [], notice: "" })
    idbDel(FILE_KEY).catch(() => {})
    this.save()
  }

  saveFragment(name: string, index?: number, replaceRange = false) {
    const { a, b, duration, fragments } = this.s
    if (!duration || !validRange({ a, b }, duration)) return
    const next = [...fragments]
    const i = index ?? next.length
    const range = index == null || replaceRange ? { a, b } : next[i]
    if (!range) return
    next[i] = { a: range.a, b: range.b, name: name.trim() || `Фрагмент ${i + 1}` }
    this.emit({ fragments: next, selected: next[i] })
    this.save()
  }

  removeFragment(index: number) {
    this.emit({ fragments: this.s.fragments.filter((_, i) => i !== index) })
    this.save()
  }

  selectFragment(index: number, play: boolean) {
    const fragment = this.s.fragments[index]
    if (!fragment) return
    this.pause()
    this.audio.currentTime = fragment.a
    this.emit({ a: fragment.a, b: fragment.b, selected: fragment, loops: 0 })
    this.save()
    if (play) this.play()
  }

  // ---------- границы ----------
  setRange(a: number, b: number) {
    const d = this.s.duration
    if (!d) return
    a = Math.max(0, Math.min(round(a), d - MIN_LEN))
    b = b >= d ? d : Math.min(d, Math.max(round(b), a + MIN_LEN))
    const t = this.audio.currentTime
    if (t < a || t > b) this.audio.currentTime = a
    this.emit({ a, b, loops: 0 })
    this.save()
  }
  nudge(edge: "a" | "b", delta: number) {
    if (edge === "a") this.setRange(this.s.a + delta, this.s.b)
    else this.setRange(this.s.a, this.s.b + delta)
  }
  markHere(edge: "a" | "b") {
    const t = this.audio.currentTime
    if (edge === "a") this.setRange(t, Math.max(this.s.b, t + MIN_LEN))
    else this.setRange(Math.min(this.s.a, t - MIN_LEN), t)
  }

  setBta(v: boolean) {
    this.emit({ bta: v })
    this.save()
  }

  // ---------- воспроизведение ----------
  applyVol() {
    this.audio.volume = Math.max(0, Math.min(1, getSettings().vol / 100))
  }

  play() {
    if (!this.s.source || this.s.loading || this.s.error) return
    this.gen++
    if (this.s.status === "signal") stopSignal()
    claimAudio("repeater")
    const t = this.audio.currentTime
    if (t < this.s.a || t >= this.s.b - 0.05) this.audio.currentTime = this.s.a
    this.applyVol()
    this.audio.play().catch(() => {})
    this.emit({ status: "playing" })
  }

  pause() {
    if (this.s.status === "idle") return
    this.gen++
    if (this.s.status === "signal") stopSignal()
    this.audio.pause()
    this.emit({ status: "paused" })
  }

  toggle() {
    if (this.s.status === "playing" || this.s.status === "signal") this.pause()
    else this.play()
  }

  // В начало фрагмента
  restart() {
    this.audio.currentTime = this.s.a
    this.emit({ loops: 0 })
    if (this.s.status !== "playing") this.play()
  }

  seek(t: number) {
    this.audio.currentTime = Math.max(0, Math.min(t, this.s.duration))
    this.emit()
  }

  // Дошли до B: Bring the action (если включён) и снова с A
  private async loop() {
    const g = ++this.gen
    this.s.loops++
    if (this.s.bta) {
      this.audio.pause()
      this.emit({ status: "signal" })
      await playSignal()
      if (g !== this.gen) return
    }
    this.audio.currentTime = this.s.a
    if (this.audio.paused) this.audio.play().catch(() => {})
    this.emit({ status: "playing" })
  }
}

const round = (x: number) => Math.round(x * 10) / 10

export const repeater = new Repeater()
export const useRepeater = () => useSyncExternalStore(repeater.subscribe, repeater.getSnapshot)
