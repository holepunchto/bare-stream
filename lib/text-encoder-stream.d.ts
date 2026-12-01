import { ReadableStream } from './readable-stream'
import { WritableStream } from './writable-stream'

/**
 * WHATWG `TextEncoderStream`. Encodes the strings written to `writable` as UTF-8 and makes the
 * bytes available from `readable`. A character split across two chunks is encoded once both
 * halves have arrived.
 */
export interface TextEncoderStream {
  /** Always `'utf-8'`. */
  readonly encoding: 'utf-8'
  readonly writable: WritableStream
  readonly readable: ReadableStream
}

export class TextEncoderStream {
  constructor()
}
