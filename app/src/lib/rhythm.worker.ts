import { analyze } from "./rhythm"

self.onmessage = ({ data }: MessageEvent<Float32Array>) => {
  self.postMessage(analyze(data))
}
