import { CustomQueuingStrategy } from './queuing-strategy'
import { ReadableStream } from './readable-stream'
import { WritableStream } from './writable-stream'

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
