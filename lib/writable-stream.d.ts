import { AbortSignal } from 'bare-abort-controller'
import { CustomQueuingStrategy } from './queuing-strategy'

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
