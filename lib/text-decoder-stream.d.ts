import { Encoding } from 'bare-encoding'
import { ReadableStream } from './readable-stream'
import { WritableStream } from './writable-stream'

/**
 * WHATWG `TextDecoderStream`. Decodes the bytes written to `writable` and makes the strings
 * available from `readable`. A character split across two chunks is decoded once all of its bytes
 * have arrived. Invalid input is replaced rather than rejected.
 */
export interface TextDecoderStream {
  /** The canonical name of the encoding. */
  readonly encoding: Encoding
  /** Always `false`, as invalid input is always replaced. */
  readonly fatal: false
  /** Whether a byte order mark at the start of the input is kept. */
  readonly ignoreBOM: boolean
  readonly writable: WritableStream
  readonly readable: ReadableStream
}

export class TextDecoderStream {
  /**
   * @param label - The encoding label (default `'utf-8'`). Accepts the same labels as the
   * `bare-encoding` `TextDecoder`, which extends the WHATWG labels with the `Buffer` encodings.
   * @param options - Options; set `ignoreBOM: true` to keep a byte order mark at the start of the
   * input.
   * @throws {INVALID_LABEL} `label` is not a supported encoding.
   */
  constructor(label?: string, options?: { ignoreBOM?: boolean })
}
