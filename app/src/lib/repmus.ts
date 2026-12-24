import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"

export const MIN_LEN = 0.5
export type RangeAB = { a: number; b: number }
export type Fragment = RangeAB & { name: string }
export type Markup = RangeAB & { fragments: Fragment[]; bta: boolean }

export function validRange(range: RangeAB, duration?: number) {
  if (!Number.isFinite(range?.a) || !Number.isFinite(range?.b) || range.a < 0 || range.b <= range.a) return false
  // Check duration only once the browser has read the actual audio metadata.
  return duration === undefined || (range.b <= duration + 0.001 && range.b - range.a >= Math.min(duration, MIN_LEN) - 1e-8)
}

function validName(name: unknown): name is string {
  return typeof name === "string" && name.trim().length > 0
}

export function validMarkup(value: Markup, duration?: number) {
  return validRange(value, duration) && typeof value.bta === "boolean" &&
    Array.isArray(value.fragments) && value.fragments.every(f => validRange(f, duration) && validName(f.name))
}

// The audio has a fixed archive path independent of the original filename.
export async function packRepmus(track: File, markup: Markup) {
  const { a, b, bta, fragments } = markup
  const audio = "track" + (track.name.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? ".bin")
  const manifest = {
    version: 1, track: { name: track.name, type: track.type, size: track.size, audio },
    a, b, bta, fragments,
  }
  const bytes = zipSync({
    "markup.json": strToU8(JSON.stringify(manifest, null, 2)),
    [audio]: new Uint8Array(await track.arrayBuffer()),
  }, { level: 0 })
  return new File([bytes], (track.name.replace(/\.[^.]+$/, "") || "track") + ".repmus", { type: "application/zip" })
}

export async function unpackRepmus(input: Blob) {
  try {
    const files = unzipSync(new Uint8Array(await input.arrayBuffer()), {
      // v1 stores both entries verbatim. Never inflate an arbitrary ZIP.
      filter: entry => entry.compression === 0 && (entry.name === "markup.json" || /^track\.[a-z0-9]{1,10}$/i.test(entry.name)),
    })
    const { version, track, a, b, fragments, bta } = JSON.parse(strFromU8(files["markup.json"]))
    const bytes = files[track.audio]
    const markup: Markup = { a, b, fragments, bta }
    if (version !== 1 || !validName(track.name) || typeof track.type !== "string" ||
      !/^track\.[a-z0-9]{1,10}$/i.test(track.audio) || !bytes?.length || bytes.length !== track.size ||
      !validMarkup(markup)) throw new Error()
    const file = new File([bytes], track.name, { type: track.type })
    return { file, markup }
  } catch {
    throw new Error("Не удалось прочитать .repmus. Проверьте файл и его версию.")
  }
}
