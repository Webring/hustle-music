import { memo, useEffect, useMemo, useRef, useState } from "react"
import { AudioLines, ChevronLeft, ChevronRight, Crosshair, Eye, EyeOff, LoaderCircle, Pause, Play, RotateCcw, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { claimAudio, registerAudio } from "@/lib/focus"
import { position, sampleRate, squares, tapError, type Grid, type Rhythm } from "@/lib/rhythm"
import RhythmWorker from "@/lib/rhythm.worker?worker&inline"
import { useSettings } from "@/lib/settings"
import { cn } from "@/lib/utils"

function clock(time: number) {
  const ticks = Math.round(time * 10)
  return `${Math.floor(ticks / 600)}:${String(Math.floor(ticks / 10) % 60).padStart(2, "0")}.${ticks % 10}`
}

export function TrainerPage({ active }: { active: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const [track, setTrack] = useState<Rhythm>()
  const [error, setError] = useState("")
  const [dragging, setDragging] = useState(false)

  function select(next?: File) {
    setTrack(undefined)
    setError("")
    setFile(next)
  }

  useEffect(() => {
    if (!file) return
    let cancelled = false
    let worker: Worker | undefined
    function fail() {
      worker?.terminate()
      if (!cancelled) setError("Не удалось разобрать файл. Попробуйте другой трек в MP3 или WAV.")
    }
    async function read(source: File) {
      // Decode at reduced sample rate for analysis only. Playback uses the original file.
      const bytes = await source.arrayBuffer()
      if (cancelled) return
      const context = new OfflineAudioContext(1, 1, sampleRate)
      const buffer = await context.decodeAudioData(bytes)
      if (cancelled) return
      const mono = new Float32Array(buffer.length)
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const channel = buffer.getChannelData(c)
        for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / buffer.numberOfChannels
      }
      worker = new RhythmWorker()
      worker.onmessage = ({ data }: MessageEvent<Rhythm>) => {
        worker?.terminate()
        if (!cancelled) setTrack(data)
      }
      worker.onerror = fail
      worker.postMessage(mono, [mono.buffer])
    }
    void read(file).catch(fail)
    return () => {
      cancelled = true
      worker?.terminate()
    }
  }, [file])

  return (
    <div hidden={!active} className="mx-auto max-w-3xl">
      <input hidden ref={input} type="file" accept="audio/*" aria-label="Аудиофайл для тренажёра" onChange={e => {
        if (e.target.files?.[0]) select(e.target.files[0])
        e.target.value = ""
      }} />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-medium tracking-tight">Тренажёр ритма</h1>
        {file && <div className="flex gap-1">
          <Button size="sm" variant="outline" onClick={() => input.current?.click()}><Upload /> Другой файл</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Убрать файл" onClick={() => select()}><X /></Button>
        </div>}
      </div>
      {!file ? (
        <div className={cn("rounded-2xl border border-dashed px-5 py-12 text-center sm:py-16", dragging && "border-primary bg-muted")}
          onDragOver={e => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => {
            e.preventDefault()
            setDragging(false)
            if (e.dataTransfer.files[0]) select(e.dataTransfer.files[0])
          }}>
          <AudioLines className="mx-auto size-9 text-primary" />
          <h2 className="mt-5 text-lg font-medium">Где начинается квадрат?</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
            Следите за четырьмя восьмёрками в своём треке. Затем скройте счёт и попробуйте поймать «раз» на слух.
          </p>
          <Button className="mt-6" size="lg" onClick={() => input.current?.click()}><Upload /> Загрузить трек</Button>
          <p className="mt-3 text-xs text-muted-foreground">Можно перетащить файл сюда. Анализ идёт в браузере.</p>
        </div>
      ) : track ? (
        <Session file={file} track={track} active={active} />
      ) : (
        <div className="rounded-2xl border p-8 text-center text-sm" role="status">
          <p className="truncate">{file.name}</p>
          {error ? <p className="mt-3 text-destructive">{error}</p> :
            <p className="mt-3 flex items-center justify-center gap-2 text-muted-foreground"><LoaderCircle className="size-4 animate-spin" /> Ищем пульс и границы квадратов…</p>}
        </div>
      )}
      <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
        Расчёт для ровного темпа и размера 4/4. В квадрате 32 счёта. Вступления, лишние такты и смена темпа могут сдвинуть разметку.
      </p>
    </div>
  )
}

const Waveform = memo(function Waveform({ track }: { track: Rhythm }) {
  const peak = Math.max(1, ...track.waveform)
  return (
    <svg viewBox="0 0 240 48" preserveAspectRatio="none" className="absolute inset-0 size-full text-primary/35" aria-hidden>
      {track.waveform.map((value, i) => {
        const height = Math.max(1, value * 44 / peak)
        return <rect key={i} x={i} y={(48 - height) / 2} width=".72" height={height} fill="currentColor" />
      })}
    </svg>
  )
})

function Session({ file, track, active }: { file: File; track: Rhythm; active: boolean }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const [time, setTime] = useState(0)
  const [grid, setGrid] = useState(track.grid)
  const [blind, setBlind] = useState(false)
  const [feedback, setFeedback] = useState("")
  const { vol } = useSettings()
  const marks = useMemo(() => squares(track, grid), [track, grid])
  const beat = 60 / grid.bpm
  const { square, row, count, index } = position(time, grid)
  const intro = index < 0

  useEffect(() => {
    const element = audio.current!
    const url = URL.createObjectURL(file)
    element.src = url
    const release = registerAudio("trainer", () => element.pause())
    return () => {
      release()
      element.pause()
      element.removeAttribute("src")
      element.load()
      URL.revokeObjectURL(url)
    }
  }, [file])
  useEffect(() => { audio.current!.volume = vol / 100 }, [vol])
  useEffect(() => { if (!active) audio.current!.pause() }, [active])
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => setTime(audio.current!.currentTime), 30)
    return () => clearInterval(id)
  }, [playing])

  function seek(t: number) {
    const value = Math.max(0, Math.min(t, track.duration))
    audio.current!.currentTime = value
    setTime(value)
    setFeedback("")
  }
  function toggle() {
    const element = audio.current!
    if (!element.paused) return element.pause()
    claimAudio("trainer")
    setError(false)
    element.play().catch(e => { if (e.name !== "AbortError") setError(true) })
  }
  function tap() {
    const delta = tapError(audio.current!.currentTime, grid, track.duration)
    const error = Math.abs(delta)
    const result = error < Math.min(0.16, beat / 3) ? "В точку!" : delta < 0 ? "Раньше" : "Позже"
    setFeedback(`${result} · ${error.toFixed(2)} с от «раз» по сетке`)
  }

  return (
    <>
      <audio ref={audio} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)} onError={() => setError(true)} />
      <section className="rounded-2xl border bg-card p-4 sm:p-7">
        <div className="flex items-center justify-between gap-3">
          <h2 className="truncate font-medium" title={file.name}>{file.name}</h2>
          <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-medium tabular">{grid.bpm} BPM</span>
        </div>
        {track.weak && grid === track.grid && <p role="status" className="mt-3 text-sm">Пульс неясен. Поставили 110 BPM для примера. Укажите темп и начало квадрата в настройках сетки.</p>}
        <div className="my-5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium tabular">
            {blind ? "На слух" : intro ? "До первого квадрата" : `Квадрат ${square + 1} · Восьмёрка ${row + 1} из 4`}
          </span>
          <Button size="sm" variant="secondary" onClick={() => { setBlind(!blind); setFeedback("") }}>
            {blind ? <><Eye /> Показать счёт</> : <><EyeOff /> Скрыть счёт</>}
          </Button>
        </div>
        {blind ? (
          <div className="flex min-h-48 flex-col items-center justify-center gap-4 rounded-xl bg-muted/50 px-3 text-center">
            <p className="text-sm">Нажмите на первый счёт нового квадрата.</p>
            <Button size="lg" className="h-14 px-8 text-lg" disabled={!playing}
              onPointerDown={e => { if (e.isPrimary && e.button === 0) tap() }}
              onClick={e => { if (!e.detail) tap() }}>Вот раз!</Button>
            <p className="text-sm text-muted-foreground tabular" role="status">{playing ? feedback || "Слушайте переход" : "Включите трек"}</p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <div className="flex items-center justify-center gap-4 rounded-xl bg-primary/5 py-3 sm:flex-col">
              <span className="text-6xl font-semibold leading-none tabular sm:text-8xl">{intro ? "–" : count}</span>
              <span className="text-sm font-medium text-primary">{intro ? `через ${(grid.first - time).toFixed(1)} с` :
                index % 32 === 0 ? "Начало квадрата" : row === 3 ? "До «раз» · " + (9 - count) : "Счёт"}</span>
            </div>
            <div className="grid grid-cols-8 gap-1.5 tabular" aria-label="Сетка квадрата">
              {Array.from({ length: 32 }, (_, i) => {
                const current = !intro && i === index % 32
                const at = grid.first + (Math.max(0, square) * 32 + i) * beat
                return <button key={i} onClick={() => seek(at)} disabled={at >= track.duration}
                  aria-label={`Восьмёрка ${1 + Math.floor(i / 8)}, счёт ${1 + i % 8}`} aria-current={current || undefined}
                  className={cn("h-10 rounded-lg bg-muted/60 text-sm text-muted-foreground hover:ring-1 disabled:opacity-30 sm:h-12",
                    !intro && i < index % 32 && "bg-primary/10 text-foreground",
                    i % 8 === 0 && "font-bold text-foreground",
                    current && "bg-primary font-bold text-primary-foreground")}>{i % 8 + 1}</button>
              })}
            </div>
          </div>
        )}
        <div className="relative mt-6 h-12 rounded-sm focus-within:ring-2">
          <Waveform track={track} />
          {!blind && marks.map(mark => <div key={mark.time} style={{ left: mark.time / track.duration * 100 + "%" }}
            className={cn("absolute inset-y-0 w-px bg-foreground/30", mark.strong && "w-0.5 bg-foreground")} />)}
          <div className="absolute inset-y-0 w-0.5 bg-primary ring-2 ring-background" style={{ left: time / track.duration * 100 + "%" }} />
          <input type="range" min={0} max={track.duration} step={0.01} aria-label="Позиция в треке" value={time}
            onChange={e => seek(+e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted-foreground tabular"><span>{clock(time)}</span><span>{clock(track.duration)}</span></div>
        <div className="mt-2 flex items-center justify-center gap-3">
          <Button variant="ghost" size="icon" aria-label="В начало трека" onClick={() => seek(0)}><RotateCcw /></Button>
          <Button variant="outline" size="icon-lg" aria-label="Назад на восьмёрку" onClick={() => seek(time - 8 * beat)}><ChevronLeft /></Button>
          <Button size="icon" className="size-12 rounded-full" aria-label={playing ? "Пауза" : "Играть"} onClick={toggle}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <Button variant="outline" size="icon-lg" aria-label="Вперёд на восьмёрку" onClick={() => seek(time + 8 * beat)}><ChevronRight /></Button>
          <select className="h-8 rounded-md bg-background text-xs" aria-label="Скорость" defaultValue="1"
            onChange={e => { audio.current!.playbackRate = +e.target.value }}>
            {[0.5, 0.75, 0.9, 1].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
          </select>
        </div>
        {error && <p className="mt-3 text-sm text-destructive" role="alert">Браузер не смог воспроизвести файл.</p>}
      </section>
      {!blind && <>
        <GridControls grid={grid} original={track.grid} duration={track.duration} onChange={setGrid} now={() => audio.current!.currentTime} />
        <section className="mt-6">
          <h2 className="font-medium">Переходы между квадратами</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Знак ◆ отмечает возможную смену звучания. Выберите квадрат, чтобы услышать последнюю восьмёрку перед ним.
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {marks.map((mark, i) => <button key={i} onClick={() => {
              seek(mark.time - 8 * beat)
              if (audio.current!.paused) toggle()
            }} aria-label={`Подводка к квадрату ${i + 1}${mark.strong ? ", заметная смена" : ""}`}
              className={cn("rounded-lg border py-2 text-sm tabular hover:bg-muted", i === square && "ring-1 ring-primary", mark.strong && "border-primary bg-primary/10 font-bold")}>
              {i + 1} {mark.strong && "◆"}
              <span className="block text-xs text-muted-foreground">{clock(mark.time)}</span>
            </button>)}
          </div>
        </section>
      </>}
    </>
  )
}

function GridControls({ grid, original, duration, onChange, now }: {
  grid: Grid; original: Grid; duration: number; onChange: (grid: Grid) => void; now: () => number
}) {
  const beat = 60 / grid.bpm
  function move(first: number) {
    onChange({ ...grid, first: Math.max(0, Math.min(first, duration - 0.001)) })
  }
  return (
    <details className="mt-4 rounded-xl border p-4 text-sm">
      <summary className="cursor-pointer font-medium">Настроить сетку · первый «раз» в {clock(grid.first)}</summary>
      <p className="mt-4 text-muted-foreground">Если счёт постепенно расходится с музыкой, уточните темп. Чтобы сдвинуть всю сетку, поставьте трек на паузу в начале любого квадрата и нажмите кнопку с прицелом.</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">BPM
          <Input className="w-28 tabular" type="number" min={40} max={240} step="0.001" key={grid.bpm} defaultValue={grid.bpm}
            onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur() }}
            onBlur={e => {
              const bpm = e.currentTarget.valueAsNumber
              if (bpm >= 40 && bpm <= 240) onChange({ ...grid, bpm })
              else e.currentTarget.value = String(grid.bpm)
            }} />
        </label>
        <Button size="sm" variant="outline" onClick={() => move(now() % (beat * 32))}><Crosshair /> Здесь «раз» квадрата</Button>
        <Button size="sm" variant="ghost" onClick={() => onChange(original)}>Сбросить</Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {[-beat, -0.02, 0.02, beat].map((delta, i) => <Button key={i} variant="secondary" size="sm"
          onClick={() => move(grid.first + delta)}>{["−1 счёт", "−20 мс", "+20 мс", "+1 счёт"][i]}</Button>)}
        <span className="text-xs text-muted-foreground tabular">{grid.first.toFixed(3)} с</span>
      </div>
    </details>
  )
}
