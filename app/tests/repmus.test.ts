import { test } from "node:test"
import assert from "node:assert/strict"
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { packRepmus, unpackRepmus, validMarkup, validRange } from "../src/lib/repmus.ts"

const track = new File([new Uint8Array([0, 127, 255, 254, 1, 0])], "Турнир.финал.mp3", { type: "audio/mpeg" })
const markup = {
  a: 12.2, b: 35.5, bta: false,
  fragments: [{ name: "Подводка", a: 0, b: 12.2 }, { name: "Припев 🎧", a: 11.9, b: 35.5 }],
}

test("проект сохраняет исходные байты, имена, пересечения, A–B и выбор сигнала", async () => {
  const packed = await packRepmus(track, markup)
  assert.equal(packed.name, "Турнир.финал.repmus")
  const entries = unzipSync(new Uint8Array(await packed.arrayBuffer()))
  assert.deepEqual(Object.keys(entries).sort(), ["markup.json", "track.mp3"])
  assert.equal(JSON.parse(strFromU8(entries["markup.json"])).version, 1)
  const restored = await unpackRepmus(packed)
  assert.deepEqual(restored.markup, markup)
  assert.equal(restored.file.name, track.name)
  assert.equal(restored.file.type, track.type)
  assert.deepEqual(await restored.file.arrayBuffer(), await track.arrayBuffer())
})

test("проект с текущим A–B без сохранённых фрагментов", async () => {
  const empty = { ...markup, fragments: [] }
  assert.deepEqual((await unpackRepmus(await packRepmus(track, empty))).markup, empty)
})

test("проверка границ с учётом длины исходного трека", () => {
  assert.ok(validMarkup(markup, 35.5))
  assert.ok(!validMarkup(markup, 35))
  assert.ok(!validMarkup({ ...markup, fragments: [{ name: " ", a: 1, b: 3 }] }, 50))
  assert.ok(!validMarkup({ ...markup, fragments: [{ name: "Кусок", a: 34, b: 37 }] }, 36))
  assert.ok(!validRange({ a: 0, b: 0.4 }, 10))
  assert.ok(!validRange({ a: -1, b: 3 }, 10))
  assert.ok(!validRange({ a: 1, b: Infinity }, 10))
  assert.ok(validRange({ a: 1.8, b: 2.3 }, 10))
  assert.ok(validRange({ a: 0, b: 0.3 }, 0.3))
})

test("повреждённые проекты, неизвестные версии и неверные фрагменты отклоняются", async () => {
  const entries = unzipSync(new Uint8Array(await (await packRepmus(track, markup)).arrayBuffer()))
  const manifest = JSON.parse(strFromU8(entries["markup.json"]))
  const archive = (patch: object) => new Blob([zipSync({
    ...entries, "markup.json": strToU8(JSON.stringify({ ...manifest, ...patch })),
  }, { level: 0 })])
  for (const data of [
    new Blob(["broken"]), archive({ version: 2 }), archive({ fragments: [null] }),
    archive({ bta: "false" }), archive({ a: 50 }), archive({ track: { ...manifest.track, size: 5 } }),
    archive({ track: { ...manifest.track, audio: "../track.mp3" } }),
    new Blob([zipSync({ "markup.json": entries["markup.json"] }, { level: 0 })]),
  ]) await assert.rejects(() => unpackRepmus(data), /repmus/)
})
