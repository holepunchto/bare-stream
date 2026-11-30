import { AbortSignal } from 'bare-abort-controller'

export interface ReadableStreamReadResult {
  value: unknown
  done: boolean
}

export interface ReadableStreamDefaultReader {
  /** Resolves once the stream closes; rejects if it errors or the lock is released. */
  readonly closed: Promise<void>

  /**
   * @returns Resolves with the next chunk as `{ value, done: false }`, or `{ value: undefined,
   * done: true }` once the stream ends; rejects with the stream's error if the stream is errored.
   */
  read(): Promise<ReadableStreamReadResult>
  /** Release the lock on the stream. Pending reads are rejected. */
  releaseLock(): void
  /**
   * @param reason - Reason for the cancellation, passed to the source's `cancel()`.
   */
  cancel(reason?: unknown): Promise<void>
}

export class ReadableStreamDefaultReader {
  /**
   * @param stream - The `ReadableStream` to read from, which the reader locks.
   * @throws {TypeError} thrown if the stream is locked.
   */
  constructor(stream: ReadableStream)
}

export interface ReadableStreamDefaultController {
  /** How much more the queue can take, `0` once closed, or `null` once errored. */
  readonly desiredSize: number | null

  /**
   * @param data - The chunk to enqueue.
   * @throws {TypeError} thrown if the stream is closed, or if `data` is `null`, which is not
   * supported as a chunk.
   */
  enqueue(data: unknown): void
  close(): void
  /**
   * @param error - The error to destroy the stream with.
   */
  error(error?: unknown): void
}

export class ReadableStreamDefaultController {
  /**
   * @param stream - The `ReadableStream` the controller manages.
   */
  constructor(stream: ReadableStream)
}

export interface UnderlyingSource {
  /**
   * Called once when the stream is created. `pull` is not called until it settles.
   * @param controller - The `ReadableStreamDefaultController` to enqueue data into.
   */
  start?(controller: ReadableStreamDefaultController): void | Promise<void>
  /**
   * Called when the stream wants more data. Not called again until it settles.
   * @param controller - The `ReadableStreamDefaultController` to enqueue data into.
   */
  pull?(controller: ReadableStreamDefaultController): void | Promise<void>
  /**
   * Called when the stream is cancelled, including when a stream from `Readable.fromWeb()` is
   * destroyed. Not called when the source errors or once the stream has ended.
   * @param reason - Reason the stream was cancelled.
   */
  cancel?(reason?: unknown): void | Promise<void>
}

export interface CustomQueuingStrategy {
  highWaterMark?: number
  /**
   * @param chunk - The chunk to measure.
   */
  size?: (chunk: unknown) => number
}

export interface StreamPipeOptions {
  /** Leave the destination open when the source ends. */
  preventClose?: boolean
  /** Leave the destination unaborted when the source errors. */
  preventAbort?: boolean
  /** Leave the source uncancelled when the destination errors or closes. */
  preventCancel?: boolean
  /** Stop piping, aborting the destination and cancelling the source, when the signal aborts. */
  signal?: AbortSignal
}

export interface ReadableStream extends AsyncIterable<unknown> {
  /** `true` while a reader, a pipe, a tee, or an iterator holds the stream. */
  readonly locked: boolean

  /**
   * @throws {TypeError} thrown if the stream is locked.
   */
  getReader(): ReadableStreamDefaultReader
  /**
   * @param reason - Reason for the cancellation, passed to the source's `cancel()`.
   */
  cancel(reason?: unknown): Promise<void>
  /**
   * Split the stream into two independent `ReadableStream` branches. Locks the stream for good.
   * @throws {TypeError} thrown if the stream is locked.
   */
  tee(): [ReadableStream, ReadableStream]
  /**
   * Pipe the stream into `destination`, locking both until piping stops.
   * @param destination - The `WritableStream` to pipe into.
   * @returns Resolves once piping is done; rejects with the error that stopped it, or a
   * `TypeError` if either stream is locked.
   */
  pipeTo(destination: WritableStream, opts?: StreamPipeOptions): Promise<void>
  /**
   * Pipe the stream into the writable side of `transform` and return its readable side.
   * @param transform - A pair of streams, such as a `TransformStream`.
   * @throws {TypeError} thrown if this stream or the writable side of `transform` is locked.
   */
  pipeThrough<T extends ReadableStream>(
    transform: { writable: WritableStream; readable: T },
    opts?: StreamPipeOptions
  ): T
  /**
   * Iterate the chunks of the stream, locking it until the iteration ends. Ending the iteration
   * early cancels the stream, unless `preventCancel` is set.
   * @throws {TypeError} thrown if the stream is locked.
   */
  values(opts?: ReadableStreamIteratorOptions): AsyncIterableIterator<unknown>
  [Symbol.asyncIterator](opts?: ReadableStreamIteratorOptions): AsyncIterableIterator<unknown>
}

export interface ReadableStreamIteratorOptions {
  /** Leave the stream uncancelled when the iteration ends early. */
  preventCancel?: boolean
}

export class ReadableStream {
  /**
   * @param underlyingSource - May provide `start`, `pull`, and `cancel` methods, which are called
   * with it as `this`.
   * @param queuingStrategy - Defaults to a high water mark of 1 chunk.
   * @throws {RangeError} thrown if a high water mark is negative or not a number.
   * @throws thrown if `start()` throws.
   */
  constructor(underlyingSource?: UnderlyingSource, queuingStrategy?: CustomQueuingStrategy)

  /**
   * Create a `ReadableStream` from the values of an iterable or async iterable. Strings and bytes
   * are iterated too.
   * @param iterable - The iterable or async iterable to read from.
   * @throws {TypeError} thrown if `iterable` is not iterable.
   */
  static from(iterable: Iterable<unknown> | AsyncIterable<unknown>): ReadableStream
}

export interface QueuingStrategyOptions {
  highWaterMark: number
}

interface QueuingStrategy {
  readonly highWaterMark: number

  /**
   * Measure a chunk, as a function of the chunk.
   */
  readonly size: (chunk: unknown) => number
}

declare class QueuingStrategy {
  constructor(opts: QueuingStrategyOptions)
}

export { type QueuingStrategy }

export class CountQueuingStrategy extends QueuingStrategy {}

export class ByteLengthQueuingStrategy extends QueuingStrategy {}

/**
 * @param value - The value to test.
 */
export function isReadableStream(value: unknown): value is ReadableStream

/**
 * @param stream - The stream to test.
 */
export function isReadableStreamErrored(stream: ReadableStream): boolean

/**
 * Return `true` if `stream`, or the stream it wraps, has been read from or cancelled.
 * @param stream - The stream to test.
 */
export function isReadableStreamDisturbed(stream: ReadableStream): boolean

export interface WritableStreamDefaultWriter {
  /** How much more the queue can take, `0` once closed, or `null` once errored. */
  readonly desiredSize: number | null
  /** Resolves once the stream closes; rejects if it errors or the lock is released. */
  readonly closed: Promise<void>
  /** Resolves once the queue has drained. */
  readonly ready: Promise<void>

  /**
   * @param chunk - The chunk to write.
   * @returns Resolves once `chunk` has been written; rejects with the stream's error if the stream
   * is or becomes errored, or with a `TypeError` if the stream is closing or closed, or if `chunk`
   * is `null`, which is not supported as a chunk.
   */
  write(chunk: unknown): Promise<void>
  /** Release the lock on the stream. */
  releaseLock(): void
  /**
   * @returns Resolves once the stream has finished closing; rejects with the stream's error if
   * the stream is or becomes errored, or with a `TypeError` if the stream is already closing or
   * closed.
   */
  close(): Promise<void>
  /**
   * @param reason - Reason for the abort, passed to the sink's `abort()`.
   */
  abort(reason?: unknown): Promise<void>
}

export class WritableStreamDefaultWriter {
  /**
   * @param stream - The `WritableStream` to write to, which the writer locks.
   * @throws {TypeError} thrown if the stream is locked.
   */
  constructor(stream: WritableStream)
}

export interface WritableStreamDefaultController {
  /** Aborted with the abort reason once the stream is aborted, even while a write is in progress. */
  readonly signal: AbortSignal

  /**
   * @param err - The error to destroy the stream with.
   */
  error(err?: unknown): void
}

export class WritableStreamDefaultController {
  /**
   * @param stream - The `WritableStream` the controller manages.
   */
  constructor(stream: WritableStream)
}

export interface UnderlyingSink {
  /**
   * Called once when the stream is created. Writes wait until it settles.
   * @param controller - The `WritableStreamDefaultController` to signal errors through.
   */
  start?(controller: WritableStreamDefaultController): void | Promise<void>
  /**
   * @param chunk - The chunk to write.
   * @param controller - The `WritableStreamDefaultController` to signal errors through.
   */
  write?(chunk: unknown, controller: WritableStreamDefaultController): void | Promise<void>
  /** Called once all writes are done after the stream is closed. */
  close?(): void | Promise<void>
  /**
   * Called when the stream is aborted, including when a stream from `Writable.fromWeb()` is
   * destroyed. Not called when the sink errors or once its `close()` has succeeded.
   * @param reason - Reason the stream was aborted.
   */
  abort?(reason?: unknown): void | Promise<void>
}

export interface WritableStream {
  /** `true` while a writer or a pipe holds the stream. */
  readonly locked: boolean

  /**
   * @throws {TypeError} thrown if the stream is locked.
   */
  getWriter(): WritableStreamDefaultWriter
  /**
   * @param reason - Reason for the abort, passed to the sink's `abort()`.
   */
  abort(reason?: unknown): Promise<void>
  /**
   * @returns Resolves once the stream has finished closing; rejects with the stream's error if
   * the stream is or becomes errored, or with a `TypeError` if the stream is already closing or
   * closed.
   */
  close(): Promise<void>
}

export class WritableStream {
  /**
   * @param underlyingSink - May provide `start`, `write`, `close`, and `abort` methods, which are
   * called with it as `this`.
   * @param queuingStrategy - Defaults to a high water mark of 1 chunk.
   * @throws {RangeError} thrown if a high water mark is negative or not a number.
   * @throws thrown if `start()` throws.
   */
  constructor(underlyingSink?: UnderlyingSink, queuingStrategy?: CustomQueuingStrategy)
}

/**
 * @param value - The value to test.
 */
export function isWritableStream(value: unknown): value is WritableStream

export interface TransformStreamDefaultController {
  /** How much more the readable side can take, `0` once closed, or `null` once errored. */
  readonly desiredSize: number | null

  /**
   * @param data - The chunk to enqueue.
   * @throws {TypeError} thrown if the stream is closed, or if `data` is `null`, which is not
   * supported as a chunk.
   */
  enqueue(data: unknown): void
  /**
   * @param error - The error to destroy the stream with.
   */
  error(error?: unknown): void
  terminate(): void
}

export class TransformStreamDefaultController {
  /**
   * @param stream - The `TransformStream` the controller manages.
   */
  constructor(stream: TransformStream)
}

export interface Transformer {
  /**
   * Called once when the stream is created. Transforms wait until it settles.
   * @param controller - The `TransformStreamDefaultController` to enqueue output or signal errors
   * through.
   */
  start?(controller: TransformStreamDefaultController): void | Promise<void>
  /**
   * Defaults to passing each chunk through unchanged.
   * @param chunk - The chunk to transform.
   * @param controller - The `TransformStreamDefaultController` to enqueue output or signal errors
   * through.
   */
  transform?(chunk: unknown, controller: TransformStreamDefaultController): void | Promise<void>
  /**
   * @param controller - The `TransformStreamDefaultController` to enqueue output or signal errors
   * through.
   */
  flush?(controller: TransformStreamDefaultController): void | Promise<void>
  /**
   * Called when the readable side is cancelled or the writable side is aborted.
   * @param reason - Reason the stream was cancelled or aborted.
   */
  cancel?(reason?: unknown): void | Promise<void>
}

export interface TransformStream {
  readonly writable: WritableStream
  readonly readable: ReadableStream
}

export class TransformStream {
  /**
   * @param transformer - May provide `start`, `transform`, `flush`, and `cancel` methods, which
   * are called with it as `this`.
   * @throws {RangeError} thrown if a high water mark is negative or not a number.
   * @throws thrown if `start()` throws.
   */
  constructor(
    transformer?: Transformer,
    writableStrategy?: CustomQueuingStrategy,
    readableStrategy?: CustomQueuingStrategy
  )
}

/**
 * Return `true` if `value` is a web `TransformStream`.
 * @param value - The value to test.
 */
export function isTransformStream(value: unknown): value is TransformStream
