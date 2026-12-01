import EventEmitter, { EventMap } from 'bare-events'
import { BufferEncoding } from 'bare-buffer'
import { AbortSignal } from 'bare-abort-controller'

declare global {
  interface SymbolConstructor {
    readonly asyncDispose: unique symbol
  }
}

/** The encodings accepted for strings, as supported by `bare-encoding`. */
type StringEncoding = BufferEncoding | 'base64url'

interface StreamCallback {
  (err?: Error | null): void
}

interface StreamEvents extends EventMap {
  /**
   * Emitted once the stream has opened. Only a stream with an open hook, given as the `open`
   * option or as an `_open()` method, emits it.
   */
  open: []
  /**
   * Emitted once the stream has fully closed. Always the last event, and emitted even if an `error`
   * event had no listener.
   */
  close: []
  error: [err: Error]
}

interface StreamOptions<S extends Stream = Stream> {
  /** Open the stream right away instead of on first use. */
  eagerOpen?: boolean
  /**
   * The buffer size, as measured by `byteLength`, at which backpressure applies. Defaults to 65536,
   * or 16 in object mode.
   * @throws {StreamError} thrown with `INVALID_ARGUMENT` if it is not a number of 0 or more.
   */
  highWaterMark?: number
  /** Pass strings through as is instead of encoding them, and count chunks instead of bytes. */
  objectMode?: boolean
  /** Map each chunk before it is buffered. */
  map?(data: unknown): unknown
  /**
   * Measure each chunk. Defaults to 1 in object mode, and otherwise to `byteLength` for bytes and
   * 1024 for anything else.
   */
  byteLength?(data: unknown): number
  /** Destroy the stream with an `OPERATION_ABORTED` error, caused by the reason, on abort. */
  signal?: AbortSignal
  /**
   * Throwing destroys the stream with the thrown error.
   * @param cb - Called with an error, or `null`, once opening finishes.
   */
  open?(this: S, cb: StreamCallback): void
  /** Alias of `open`. */
  construct?(this: S, cb: StreamCallback): void
  /**
   * Called as soon as `destroy()` is called. `destroy` waits for a write in progress to
   * finish, so use this to cancel a write that would otherwise never finish. Throwing
   * destroys the stream with the thrown error.
   */
  predestroy?(this: S): void
  /**
   * Throwing destroys the stream with the thrown error.
   * @param err - The error the stream is being destroyed with, or `null` for a clean destroy.
   * @param cb - Called with an error, or `null` on success.
   */
  destroy?(this: S, err: Error | null, cb: StreamCallback): void
}

interface Stream<M extends StreamEvents = StreamEvents> extends EventEmitter<M> {
  /**
   * @param cb - Called with an error, or `null`, once opening finishes.
   */
  _open(cb: StreamCallback): void
  _predestroy(): void
  /**
   * @param err - The error the stream is being destroyed with, or `null` for a clean destroy.
   * @param cb - Called with an error, or `null` on success.
   */
  _destroy(err: Error | null, cb: StreamCallback): void

  /** `true` once `destroy()` has been called. */
  readonly destroyed: boolean
  /** Same as `destroyed`. */
  readonly destroying: boolean
  /** `true` once `close` has been emitted. */
  readonly closed: boolean
  /** The error the stream was destroyed with, or `null`. */
  readonly errored: Error | null

  /**
   * @param err - The error to destroy the stream with; omit or pass `null` for a clean destroy.
   */
  destroy(err?: Error | null): this

  /**
   * Destroy the stream and wait for it to close. Rejects with the error the stream was destroyed
   * with, or with the error of a failing `_destroy()`.
   */
  [Symbol.asyncDispose](): Promise<void>
}

declare class Stream {
  /**
   * Create a stream. A stream with neither a readable nor a writable side stays open until
   * `destroy()` is called.
   */
  constructor(opts?: StreamOptions)
}

interface PipeOptions {
  end?: boolean
}

interface ReadableEvents extends StreamEvents {
  /** Emitted with each chunk of data read from the stream. */
  data: [data: unknown]
  /** Emitted once the readable side has ended and no more data will be read. */
  end: []
  /** Emitted when data is available to be read from the stream. */
  readable: []
  /** Emitted with the destination when the stream begins piping into it. */
  piping: [dest: Writable]
}

interface ReadableOptions<S extends Readable = Readable> extends StreamOptions<S> {
  /** Decode the data read from the stream to strings. */
  encoding?: StringEncoding
  /** Like `highWaterMark`, for the readable side only. Ignored if `highWaterMark` is given. */
  readableHighWaterMark?: number
  /** Like `objectMode`, for the readable side only. Ignored if `objectMode` is `true`. */
  readableObjectMode?: boolean
  /** Like `map`, for the readable side only. */
  mapReadable?(data: unknown): unknown
  /** Like `byteLength`, for the readable side only. */
  byteLengthReadable?(data: unknown): number
  /**
   * Called when the stream wants more data. Push it with `push()`.
   * @param size - The high water mark of the stream.
   */
  read?(this: S, size: number): void
}

interface Readable<M extends ReadableEvents = ReadableEvents>
  extends Stream<M>, AsyncIterable<unknown> {
  /**
   * @param size - The high water mark of the stream.
   */
  _read(size: number): void

  /**
   * Iterate the chunks of the stream. The stream is destroyed once the iteration finishes, whether
   * it reaches the end, stops early or fails, even if a writable side is still open. A writable side
   * that is finishing when the iteration reaches the end, or that ends with the readable side
   * because `allowHalfOpen` is `false`, is left to finish first. If the stream is destroyed before
   * it ends, the iteration fails with a `PREMATURE_CLOSE` error.
   */
  [Symbol.asyncIterator](): AsyncIterator<unknown>

  /**
   * Iterate the chunks of the stream, like `[Symbol.asyncIterator]()`.
   * @param opts - Set `destroyOnReturn: false` to leave the stream open when the iteration stops
   * early, so that it can be read again.
   */
  iterator(opts?: { destroyOnReturn?: boolean }): AsyncIterableIterator<unknown>

  /** `true` while the stream can still be read from. */
  readonly readable: boolean
  /** `true` once `end` has been emitted. */
  readonly readableEnded: boolean
  /**
   * `true` while the stream is flowing, either resumed or piped without backpressure. Setting it to
   * `true` or `false` resumes or pauses the stream, and setting it to `null` pauses it until the
   * next `data` listener or `pipe()` starts it again.
   */
  get readableFlowing(): boolean
  set readableFlowing(flowing: boolean | null)
  /** The size of the buffer, as measured by `byteLength`. */
  readonly readableLength: number
  /** The high water mark of the readable side. */
  readonly readableHighWaterMark: number
  /** `true` if the readable side is in object mode. */
  readonly readableObjectMode: boolean
  /** `true` once any data has been read from the stream. */
  readonly readableDidRead: boolean
  /** The encoding set with `setEncoding()` or the `encoding` option, or `null` if strings are not decoded. */
  readonly readableEncoding: StringEncoding | null
  /** `true` if the stream was destroyed before `end` was emitted. */
  readonly readableAborted: boolean

  /**
   * @param data - Data to add to the buffer, or `null` to end the stream. Strings are encoded
   * unless the stream is in object mode.
   * @param encoding - Encoding of a string `data`. Defaults to `'utf8'`.
   * @returns `false` once the buffer is full.
   * @throws {StreamError} thrown with `UNKNOWN_ENCODING` for an unknown encoding.
   */
  push(data: unknown | null, encoding?: StringEncoding): boolean
  /**
   * @param data - Data to prepend to the buffer, or `null` to end the stream. Strings are encoded
   * unless the stream is in object mode.
   * @param encoding - Encoding of a string `data`. Defaults to `'utf8'`.
   * @throws {StreamError} thrown with `UNKNOWN_ENCODING` for an unknown encoding.
   */
  unshift(data: unknown | null, encoding?: StringEncoding): boolean
  /**
   * Return the next buffered chunk, or `null` if there is none.
   * @param size - Pass `0` to only start reading, without taking a chunk.
   */
  read(size?: number): unknown | null

  resume(): this
  pause(): this

  /**
   * @param dest - The destination stream to write into. If it closes or fails before the stream
   * ends, piping stops and the stream is paused, so another consumer can read the rest.
   * @param cb - Called with an error, or `null`, once piping is done. A destination that closes
   * early without an error gives a `PREMATURE_CLOSE` error.
   */
  pipe<S extends WritableLike>(dest: S, cb?: StreamCallback): S
  /**
   * @param dest - The destination stream to write into. If it closes or fails before the stream
   * ends, piping stops and the stream is paused, so another consumer can read the rest.
   * @param opts - Set `end: false` to leave the destination open once the source ends.
   * @param cb - Called with an error, or `null`, once piping is done. A destination that closes
   * early without an error gives a `PREMATURE_CLOSE` error.
   */
  pipe<S extends WritableLike>(dest: S, opts?: PipeOptions, cb?: StreamCallback): S

  /**
   * @param encoding - Encoding used to decode the data read from the stream to strings. A character
   * split across chunks is held back until it is complete, and a leading byte order mark is kept.
   * @throws {StreamError} thrown with `UNKNOWN_ENCODING` for an unknown encoding.
   */
  setEncoding(encoding: StringEncoding): this
}

declare class Readable<M extends ReadableEvents = ReadableEvents> extends Stream<M> {
  /** A readable stream. */
  constructor(opts?: ReadableOptions)

  /**
   * Create a readable stream in object mode from `data`, which may be a value, an iterable, or
   * an async iterable. A `bare-stream` readable is returned as is.
   * @param data - A value, iterable, or async iterable to read from. Strings and bytes are read as
   * a single value.
   */
  static from(
    data: unknown | Iterable<unknown> | AsyncIterable<unknown>,
    opts?: ReadableOptions
  ): Readable

  /**
   * @param rs - The stream to check.
   */
  static isBackpressured(rs: Readable): boolean

  /**
   * Return `true` if the stream is not flowing.
   * @param rs - The stream to check.
   */
  static isPaused(rs: Readable): boolean
}

interface WritableEvents extends StreamEvents {
  /**
   * Emitted when the write buffer has drained and writing can resume. Adding a listener does not
   * open the stream.
   */
  drain: []
  /** Emitted once the writable side has finished and all writes have flushed. */
  finish: []
  /** Emitted with the source readable when a stream begins piping into this stream. */
  pipe: [src: Readable]
}

interface WritableOptions<S extends Writable = Writable> extends StreamOptions<S> {
  /**
   * Set to `false` to pass strings on to `write`, `writev` and `transform` as is, with their
   * encoding, instead of encoding them. Such strings count their length towards the high water
   * mark. Defaults to `true`.
   */
  decodeStrings?: boolean
  /** The encoding of strings written without one. Defaults to `'utf8'`. */
  defaultEncoding?: StringEncoding
  /** Like `highWaterMark`, for the writable side only. Ignored if `highWaterMark` is given. */
  writableHighWaterMark?: number
  /** Like `objectMode`, for the writable side only. Ignored if `objectMode` is `true`. */
  writableObjectMode?: boolean
  /** Like `map`, for the writable side only. */
  mapWritable?(data: unknown): unknown
  /** Like `byteLength`, for the writable side only. */
  byteLengthWritable?(data: unknown): number
  /**
   * @param data - The chunk to write.
   * @param encoding - `'buffer'`, or the encoding of a string when strings are not decoded.
   * @param cb - Called with an error, or `null` on success.
   */
  write?(this: S, data: unknown, encoding: 'buffer' | StringEncoding, cb: StreamCallback): void
  /**
   * Called instead of `write` when more than one chunk is queued.
   * @param batch - Queued chunks to write, each with its `chunk` and `encoding`.
   * @param cb - Called with an error, or `null` on success.
   */
  writev?(
    this: S,
    batch: { chunk: unknown; encoding: 'buffer' | StringEncoding }[],
    cb: StreamCallback
  ): void
  /**
   * Throwing destroys the stream with the thrown error.
   * @param cb - Called with an error, or `null` on success.
   */
  final?(this: S, cb: StreamCallback): void
}

/** The parts of another writable stream, such as a Node.js stream, that `toWeb()` relies on. */
interface WritableLike {
  write(chunk: unknown): boolean
  end(data?: unknown): unknown
  destroy(err?: Error | null): unknown
  readonly destroyed?: boolean
  readonly closed?: boolean
  readonly writableEnded?: boolean
  readonly errored?: Error | null
  on(name: string, fn: (...args: any[]) => void): unknown
  off(name: string, fn: (...args: any[]) => void): unknown
}

/** The parts of another readable stream, such as a Node.js stream, that `toWeb()` relies on. */
interface ReadableLike {
  pause(): unknown
  resume(): unknown
  destroy(err?: Error | null): unknown
  readonly destroyed?: boolean
  readonly readableEnded?: boolean
  readonly errored?: Error | null
  on(name: string, fn: (...args: any[]) => void): unknown
  off(name: string, fn: (...args: any[]) => void): unknown
}

interface Writable<M extends WritableEvents = WritableEvents> extends Stream<M> {
  /**
   * @param data - The chunk to write.
   * @param encoding - `'buffer'`, or the encoding of a string when strings are not decoded.
   * @param cb - Called with an error, or `null` on success.
   */
  _write(data: unknown, encoding: 'buffer' | StringEncoding, cb: StreamCallback): void
  /**
   * @param batch - Queued chunks to write, each with its `chunk` and `encoding`.
   * @param cb - Called with an error, or `null` on success.
   */
  _writev?(
    batch: { chunk: unknown; encoding: 'buffer' | StringEncoding }[],
    cb: StreamCallback
  ): void
  /**
   * @param cb - Called with an error, or `null` on success.
   */
  _final(cb: StreamCallback): void

  /** `true` while the stream can still be written to. */
  readonly writable: boolean
  /** `true` once `end()` has been called. */
  readonly writableEnded: boolean
  /** `true` once `finish` has been emitted. */
  readonly writableFinished: boolean
  /** The size of the buffer, as measured by `byteLength`. */
  readonly writableLength: number
  /** The high water mark of the writable side. */
  readonly writableHighWaterMark: number
  /** `true` if the writable side is in object mode. */
  readonly writableObjectMode: boolean
  /** `true` while the stream is backpressured and `drain` has yet to be emitted. */
  readonly writableNeedDrain: boolean
  /** The number of `uncork()` calls needed to uncork the stream. */
  readonly writableCorked: number
  /** `true` if the stream was destroyed before `finish` was emitted. */
  readonly writableAborted: boolean

  /**
   * Write `data` to the stream.
   * @param data - Data to write. Strings are encoded unless the stream is in object mode or does
   * not decode strings.
   * @param encoding - Encoding of a string `data`. Defaults to the default encoding.
   * @param cb - Called with an error, or `null`, once the chunk has been written. Called with an
   * error if the stream is destroyed or ended before the write starts.
   * @returns `false` once the buffer is full.
   * @throws {StreamError} thrown with `UNKNOWN_ENCODING` for an unknown encoding, and with
   * `INVALID_ARGUMENT` if `data` is `null`. Writing after `end()` destroys the stream with a
   * `WRITE_AFTER_END` error instead of throwing.
   */
  write(data: unknown, cb?: StreamCallback): boolean
  write(data: unknown, encoding?: StringEncoding, cb?: StreamCallback): boolean

  /**
   * Signal that no more data will be written. If `data` is provided it is written first.
   * @param encoding - Encoding of a string `data`. Defaults to the default encoding. An unknown
   * encoding throws `UNKNOWN_ENCODING`.
   * @param cb - Called with an error, or `null`, once the stream has finished. Called with an error
   * if the stream is destroyed first.
   */
  end(cb?: StreamCallback): this
  end(data: unknown, cb?: StreamCallback): this
  end(data: unknown, encoding?: StringEncoding, cb?: StreamCallback): this

  /** Buffer writes until `uncork()` is called as many times as `cork()`, or `end()` is called. */
  cork(): void
  uncork(): void

  /**
   * @param encoding - The encoding of strings written without one.
   * @throws {StreamError} thrown with `UNKNOWN_ENCODING` for an unknown encoding.
   */
  setDefaultEncoding(encoding: StringEncoding): this
}

declare class Writable<M extends WritableEvents = WritableEvents> extends Stream<M> {
  /** A writable stream. */
  constructor(opts?: WritableOptions)

  /**
   * @param ws - The stream to check.
   */
  static isBackpressured(ws: Writable): boolean

  /**
   * Wait for everything written so far to be flushed. For a stream from elsewhere, such as a
   * Node.js or streamx stream, its own `drained()` is used where it has one, and otherwise only a
   * stream that needs to drain is waited on.
   * @param ws - The stream to wait on.
   * @returns Resolves with `true` once flushed, or `false` if the stream is destroyed first.
   */
  static drained(ws: Writable | WritableLike): Promise<boolean>
}

interface DuplexEvents extends ReadableEvents, WritableEvents {}

interface DuplexOptions<S extends Duplex = Duplex> extends ReadableOptions<S>, WritableOptions<S> {
  /**
   * Whether the writable side stays open once the readable side has ended. When `false`, the
   * writable side is ended after `'end'`. Defaults to `true`.
   */
  allowHalfOpen?: boolean

  /**
   * Set to `false` to turn the readable side off. It then counts as ended from the start, so the
   * stream closes once its writable side has finished, and pushing to it destroys the stream with
   * `PUSH_AFTER_END`. Defaults to `true`.
   */
  readable?: boolean

  /**
   * Set to `false` to turn the writable side off. It then counts as finished from the start, so the
   * stream closes once its readable side has ended, and writing to it fails with
   * `WRITE_AFTER_END`. Set both `readable` and `writable` to `false` and the stream has nothing to
   * do, so it closes right away. Defaults to `true`.
   */
  writable?: boolean
}

interface Duplex<M extends DuplexEvents = DuplexEvents> extends Readable<M>, Writable<M> {}

declare class Duplex<M extends DuplexEvents = DuplexEvents> extends Stream<M> {
  /**
   * A stream that is both readable and writable. Accepts the combined options of `Readable` and
   * `Writable`. The readable side only ends once it has been read to the end, so a duplex whose
   * readable side is never read stays open.
   */
  constructor(opts?: DuplexOptions)

  /**
   * Whether the writable side stays open once the readable side has ended.
   */
  allowHalfOpen: boolean

  /**
   * Create a duplex stream in object mode from `data`, like `Readable.from()`, with its writable
   * side already ended. A stream with both a readable and a writable side, such as a Node.js or
   * `streamx` duplex, is returned as is, and a `bare-stream` readable is wrapped in a new duplex
   * stream that reads from it.
   * @throws {StreamError} thrown with `INVALID_ARGUMENT` if `data` is a function, a stream with only
   * a writable side, or an object with `readable` or `writable` keys that is not iterable. An
   * iterable with such keys is iterated.
   * @param data - A value, iterable, or async iterable to read from. Strings and bytes are read as
   * a single value.
   */
  static from(
    data: unknown | Iterable<unknown> | AsyncIterable<unknown>,
    opts?: DuplexOptions
  ): Duplex

  /**
   * @param rs - The stream to check.
   */
  static isBackpressured(rs: Readable): boolean

  /**
   * @param rs - The stream to check.
   */
  static isPaused(rs: Readable): boolean

  /**
   * Wait for everything written so far to be flushed. For a stream from elsewhere, such as a
   * Node.js or streamx stream, its own `drained()` is used where it has one, and otherwise only a
   * stream that needs to drain is waited on.
   * @param ws - The stream to wait on.
   * @returns Resolves with `true` once flushed, or `false` if the stream is destroyed first.
   */
  static drained(ws: Writable | WritableLike): Promise<boolean>
}

interface TransformEvents extends DuplexEvents {}

interface TransformCallback {
  (err?: Error | null, data?: unknown): void
}

interface TransformOptions<S extends Transform = Transform> extends DuplexOptions<S> {
  /**
   * @param data - The chunk to transform.
   * @param encoding - `'buffer'`, or the encoding of a string when strings are not decoded.
   * @param cb - Called with an error, or `null` and optional data to push.
   */
  transform?(
    this: S,
    data: unknown,
    encoding: 'buffer' | StringEncoding,
    cb: TransformCallback
  ): void
  /**
   * @param cb - Called with an error, or `null` and optional data to push, once flushing finishes.
   */
  flush?(this: S, cb: TransformCallback): void
}

interface Transform<M extends TransformEvents = TransformEvents> extends Duplex<M> {
  /**
   * @param data - The chunk to transform.
   * @param encoding - `'buffer'`, or the encoding of a string when strings are not decoded.
   * @param cb - Called with an error, or `null` and optional data to push.
   */
  _transform(data: unknown, encoding: 'buffer' | StringEncoding, cb: TransformCallback): void
  /**
   * @param cb - Called with an error, or `null` and optional data to push, once flushing finishes.
   */
  _flush(cb: TransformCallback): void
}

declare class Transform<M extends TransformEvents = TransformEvents> extends Duplex<M> {
  /** A duplex stream where output is computed from input. */
  constructor(opts?: TransformOptions)

  static from(
    data: unknown | Iterable<unknown> | AsyncIterable<unknown>,
    opts?: DuplexOptions
  ): Duplex
}

declare class PassThrough<M extends TransformEvents = TransformEvents> extends Transform<M> {
  static from(
    data: unknown | Iterable<unknown> | AsyncIterable<unknown>,
    opts?: DuplexOptions
  ): Duplex
}

// The subpath modules export these classes as is, so each class also carries the
// types its members refer to, letting code that imports a subpath name them.
declare namespace Readable {
  export type {
    ReadableEvents,
    ReadableOptions,
    PipeOptions,
    StreamCallback,
    StringEncoding,
    WritableLike
  }
}

declare namespace Writable {
  export type { WritableEvents, WritableOptions, StreamCallback, StringEncoding }
}

declare namespace Duplex {
  export type {
    DuplexEvents,
    DuplexOptions,
    ReadableEvents,
    WritableEvents,
    PipeOptions,
    StreamCallback,
    StringEncoding,
    WritableLike
  }
}

declare namespace Transform {
  export type {
    Duplex,
    TransformEvents,
    TransformOptions,
    TransformCallback,
    DuplexEvents,
    DuplexOptions,
    ReadableEvents,
    WritableEvents,
    PipeOptions,
    StreamCallback,
    StringEncoding,
    WritableLike
  }
}

declare namespace PassThrough {
  export type {
    Transform,
    Duplex,
    TransformEvents,
    TransformOptions,
    TransformCallback,
    DuplexEvents,
    DuplexOptions,
    ReadableEvents,
    WritableEvents,
    PipeOptions,
    StreamCallback,
    StringEncoding,
    WritableLike
  }
}

export {
  Stream,
  StreamEvents,
  StreamOptions,
  StreamCallback,
  StringEncoding,
  Readable,
  ReadableEvents,
  ReadableOptions,
  PipeOptions,
  Writable,
  WritableEvents,
  WritableOptions,
  WritableLike,
  ReadableLike,
  Duplex,
  DuplexEvents,
  DuplexOptions,
  Transform,
  TransformEvents,
  TransformOptions,
  TransformCallback,
  PassThrough
}
