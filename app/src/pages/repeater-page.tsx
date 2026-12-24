import { useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Crosshair, Download, Pause, Pencil, Play, Plus, Repeat, RotateCcw, Trash2, Upload, Volume2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import { repeater, useRepeater, type RepeaterState } from "@/lib/repeater"
import { setSettings, useSettings } from "@/lib/settings"

// 1:05.3
const fmt = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0
  s = Math.round(s * 10) / 10
  const m = Math.floor(s / 60)
  const sec = s - m * 60
  return `${m}:${sec.toFixed(1).padStart(4, "0")}`
}

function EdgeControl({ label, value, edge }: { label: string; value: number; edge: "a" | "b" }) {
  return (
    <div className="rounded-xl border p-4">
      <div className="text-[11px] font-medium tracking-[0.18em] text-muted-foreground uppercase">{label}</div>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <span className="text-2xl font-medium tracking-tight tabular">{fmt(value)}</span>
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" onClick={() => repeater.nudge(edge, -0.1)} aria-label={`${label}: −0,1 с`}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => repeater.nudge(edge, 0.1)} aria-label={`${label}: +0,1 с`}>
            <ChevronRight />
          </Button>
        </div>
      </div>
      <button
        onClick={() => repeater.markHere(edge)}
        className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        <Crosshair className="size-3" /> Поставить на текущее место
      </button>
    </div>
  )
}

function Fragments({ r }: { r: RepeaterState }) {
  const [name, setName] = useState("")
  const [editing, setEditing] = useState<number>()
  const [saving, setSaving] = useState(false)
  const fragment = editing === undefined ? undefined : r.fragments[editing]
  const playing = r.status === "playing" || r.status === "signal"
  const range = `${fmt(r.a)} – ${fmt(r.b)}`

  return (
    <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Фрагменты <span className="ml-1 text-muted-foreground">{r.fragments.length}</span></h2>
        <Button size="sm" variant="outline" disabled={saving} onClick={async () => {
          setSaving(true)
          try { await repeater.download() } finally { setSaving(false) }
        }}><Download /> {saving ? "Сохраняем…" : "Скачать .repmus"}</Button>
      </div>
      <form className="mt-5" onSubmit={e => {
        e.preventDefault()
        repeater.saveFragment(name)
        setName("")
      }}>
        <label className="text-xs text-muted-foreground" htmlFor="fragment-name">Новый фрагмент · <span className="tabular">{range}</span></label>
        <div className="mt-2 flex flex-col gap-2 min-[410px]:flex-row">
          <Input id="fragment-name" value={name} onChange={e => setName(e.target.value)} placeholder="Название, например «Припев»" />
          <Button type="submit"><Plus /> Добавить</Button>
        </div>
      </form>
      {r.fragments.length === 0 ? (
        <p className="mt-5 border-t pt-4 text-sm leading-relaxed text-muted-foreground">
          Выберите начало и конец отрезка и нажмите «Добавить». Каждый фрагмент можно зациклить отдельно.
        </p>
      ) : (
        <ul className="mt-5 space-y-2">
          {r.fragments.map((f, index) => {
            const selected = r.selected === f
            const pause = selected && playing
            return (
              <li key={index} className={cn("flex items-center gap-2 rounded-xl border p-2", selected && "border-primary/40 bg-primary/5")}>
                <Button aria-label={`${pause ? "Пауза" : "Играть"} · ${f.name}`} variant={selected ? "default" : "secondary"}
                  className="rounded-full" size="icon-lg" onClick={() => pause ? repeater.pause() : repeater.selectFragment(index, true)}>
                  {pause ? <Pause /> : <Play />}
                </Button>
                <button className="min-w-0 flex-1 text-left" title={f.name} onClick={() => repeater.selectFragment(index, false)}>
                  <span className="block truncate text-sm font-medium">{f.name}</span>
                  <span className="block text-xs text-muted-foreground tabular">{fmt(f.a)} – {fmt(f.b)}</span>
                  <span className="relative mt-1.5 block h-1 rounded-full bg-muted">
                    <span className="absolute inset-y-0 min-w-px rounded-full bg-primary/60"
                      style={{ left: f.a / r.duration * 100 + "%", width: (f.b - f.a) / r.duration * 100 + "%" }} />
                  </span>
                </button>
                <Button size="icon" variant="ghost" aria-label={`Изменить · ${f.name}`} onClick={() => setEditing(index)}><Pencil /></Button>
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">В .repmus войдут исходный трек, разметка и настройка сигнала.</p>
      {fragment && editing !== undefined && (
        <Dialog open onOpenChange={open => { if (!open) setEditing(undefined) }}>
          <DialogContent>
            <form onSubmit={e => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              repeater.saveFragment(String(data.get("name")), editing, data.has("range"))
              setEditing(undefined)
            }}>
              <DialogHeader>
                <DialogTitle>Изменить фрагмент</DialogTitle>
                <DialogDescription>{fmt(fragment.a)} – {fmt(fragment.b)}</DialogDescription>
              </DialogHeader>
              <DialogBody>
                <Input name="name" aria-label="Название фрагмента" defaultValue={fragment.name} required />
                {(fragment.a !== r.a || fragment.b !== r.b) && (
                  <label className="mt-4 flex items-center gap-2">
                    <input type="checkbox" name="range" /> Заменить границы на текущие ({range})
                  </label>
                )}
              </DialogBody>
              <DialogFooter className="flex-wrap">
                <Button className="mr-auto" type="button" variant="destructive" onClick={() => {
                  if (!confirm(`Удалить фрагмент «${fragment.name}»?`)) return
                  repeater.removeFragment(editing)
                  setEditing(undefined)
                }}><Trash2 /> Удалить</Button>
                <Button type="submit">Сохранить</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}

export function RepeaterPage() {
  const r = useRepeater()
  const s = useSettings()
  const fileRef = useRef<HTMLInputElement>(null)
  const barRef = useRef<HTMLDivElement>(null)

  const upload = (
    <input
      ref={fileRef} type="file" accept="audio/*,.repmus" aria-label="Аудиофайл или .repmus" hidden
      onChange={(e) => {
        const f = e.target.files?.[0]
        if (f) void repeater.setFile(f)
        e.target.value = ""
      }}
    />
  )

  const d = r.duration || 1
  const pct = (x: number) => `${(Math.max(0, Math.min(x, d)) / d) * 100}%`
  const playing = r.status === "playing" || r.status === "signal"

  return (
    <div className={cn("mx-auto", !r.source && "max-w-2xl")}>
      {upload}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium tracking-tight">Репитер</h1>
          <p className="mt-1 text-sm text-muted-foreground">Разметьте трек и повторяйте нужные отрезки по кругу</p>
        </div>
        {r.source && (
          <div className="flex flex-wrap gap-1">
            <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()} className="text-muted-foreground">
              <Upload /> Аудио или .repmus
            </Button>
            <Button variant="ghost" size="sm" onClick={() => {
              if (!r.fragments.length || confirm("Убрать трек вместе с разметкой из репитера?")) repeater.clear()
            }} className="text-muted-foreground">
              <X /> Убрать
            </Button>
          </div>
        )}
      </div>

      {r.notice && <p className="mb-4 text-sm text-destructive" role="alert">{r.notice}</p>}
      {r.loading && <p className="mb-4 text-sm text-muted-foreground" role="status">Открываем файл…</p>}
      {!r.source ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-16 text-center">
          <Repeat className="size-6 text-muted-foreground" />
          <p className="mt-4 max-w-sm text-sm text-muted-foreground">
            Загрузите аудиофайл или откройте .repmus с готовой разметкой.
          </p>
          <div className="mt-6 flex gap-2">
            <Button onClick={() => fileRef.current?.click()}>
              <Upload /> Загрузить файл
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[1.4fr_1fr]">
          <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-6">
            <div className="min-w-0">
              <div className="truncate text-xl font-medium tracking-tight">
                {r.source.name}
              </div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <span className="truncate text-sm text-muted-foreground">
                  {r.selected?.name ?? "Текущий отрезок"}
                </span>
                <Button size="sm" variant="secondary" onClick={() => repeater.setRange(0, r.duration)}>Весь трек</Button>
              </div>
            </div>

            {r.error ? (
              <p className="mt-8 text-sm text-destructive">Не удалось загрузить трек.</p>
            ) : (
              <>
                {/* Весь трек: отрезок A–B и текущее место. Клик — перемотка. */}
                <div className="mt-8">
                  <div
                    ref={barRef}
                    className="relative h-8 cursor-pointer"
                    onClick={(e) => {
                      const rect = barRef.current!.getBoundingClientRect()
                      repeater.seek(((e.clientX - rect.left) / rect.width) * r.duration)
                    }}
                    title="Перемотать"
                  >
                    <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted" />
                    <div
                      className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-primary/35"
                      style={{ left: pct(r.a), width: `calc(${pct(r.b)} - ${pct(r.a)})` }}
                    />
                    <div
                      className="absolute top-1/2 h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground"
                      style={{ left: pct(r.time) }}
                    />
                  </div>
                  <Slider
                    value={[r.a, r.b]}
                    min={0}
                    max={d}
                    step={0.1}
                    disabled={r.loading}
                    onValueChange={(v) => {
                      const [a, b] = v as number[]
                      repeater.setRange(a, b)
                    }}
                    className="mt-2"
                  />
                  <div className="mt-2 flex justify-between text-xs text-muted-foreground tabular">
                    <span>0:00</span>
                    <span>{r.loading ? "загрузка…" : fmt(r.duration)}</span>
                  </div>
                </div>

                <div className="mt-6 grid gap-3 sm:grid-cols-2">
                  <EdgeControl label="Начало" value={r.a} edge="a" />
                  <EdgeControl label="Конец" value={r.b} edge="b" />
                </div>

                <div className="mt-8 flex items-center justify-between">
                  <div className="w-28 text-xs text-muted-foreground tabular">
                    <div>фрагмент {fmt(r.b - r.a)}</div>
                    <div className="mt-0.5">повтор {r.loops}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" onClick={() => repeater.restart()} aria-label="В начало фрагмента">
                      <RotateCcw />
                    </Button>
                    <Button size="icon" className="size-12 rounded-full" onClick={() => repeater.toggle()} disabled={r.loading} aria-label="Играть / пауза">
                      {playing ? <Pause className="size-5" /> : <Play className="size-5 translate-x-px" />}
                    </Button>
                  </div>
                  <div className={cn("w-28 text-right text-xs tabular", r.status === "signal" ? "text-primary" : "text-muted-foreground")}>
                    {r.status === "signal" ? "Bring the action" : fmt(r.time)}
                  </div>
                </div>
              </>
            )}

            <Separator className="my-6" />

            <div className="flex items-start justify-between gap-6">
              <div>
                <div className="text-sm">Bring the action</div>
                <div className="mt-0.5 text-xs text-muted-foreground">Звучит перед каждым повтором</div>
              </div>
              <Switch checked={r.bta} onCheckedChange={(v) => repeater.setBta(v)} className="mt-0.5" />
            </div>
            <div className="mt-5 flex items-center gap-3 text-muted-foreground">
              <Volume2 className="size-4" />
              <Slider
                value={[s.vol]}
                onValueChange={(v) => {
                  setSettings({ vol: (v as number[])[0] })
                  repeater.applyVol()
                }}
                className="max-w-48"
              />
            </div>
          </section>
          {!r.error && !r.loading && <Fragments r={r} />}
        </div>
      )}
    </div>
  )
}
