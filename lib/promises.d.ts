import { AbortSignal } from 'bare-abort-controller'
import {
  Readable,
  Writable,
  Duplex,
  ReadableLike,
  WritableLike,
  StreamLike,
  PipelineSource,
  PipelineTransform,
  PipelineDestination
} from '..'

export interface PipelineOptions {
  /** Destroys the streams and rejects the pipeline when aborted. */
  signal?: AbortSignal
  /** Whether to end the last stream once the stream before it ends. Defaults to `true`. */
  end?: boolean
}

type Streams = [
  src: Readable | ReadableLike,
  ...transforms: (Duplex | (ReadableLike & WritableLike))[],
  dest: Writable | WritableLike
]

/**
 * Pipe a series of streams together, propagating errors and cleaning up on completion.
 * @param streams - A `Readable` source, zero or more `Duplex` transforms, and a `Writable`
 * destination. A stage may also be a function: the first one returns an iterable, a later one
 * takes the iterable or stream of the stage before it and returns the next iterable, or, as the
 * last stage, a promise for the result. Each function is passed an object whose `signal` is
 * aborted once the pipeline settles. Web streams are not stages, except a `ReadableStream` source,
 * which is read as an async iterable.
 * @returns Resolves with the result of a last function stage once the pipeline finishes; rejects
 * with the error that stopped it, or with `INVALID_ARGUMENT` if the stages are not valid.
 */
export function pipeline(streams: Streams, opts?: PipelineOptions): Promise<void>

export function pipeline(...streams: Streams): Promise<void>

export function pipeline(...streams: [...Streams, opts: PipelineOptions]): Promise<void>

export function pipeline(
  stages: [PipelineSource, ...PipelineTransform[], PipelineDestination],
  opts?: PipelineOptions
): Promise<unknown>

export function pipeline(
  ...args: [PipelineSource, ...PipelineTransform[], PipelineDestination]
): Promise<unknown>

export function pipeline(
  ...args: [PipelineSource, ...PipelineTransform[], PipelineDestination, PipelineOptions]
): Promise<unknown>

/**
 * Wait for a stream to finish.
 * @param stream - The stream to wait on.
 * @param opts - Set `readable: false` or `writable: false` to not wait for that side.
 * @returns Resolves once the stream has finished; rejects with its error, or with a
 * `PREMATURE_CLOSE` error if it closed before ending or finishing.
 */
export function finished(
  stream: StreamLike,
  opts?: { readable?: boolean; writable?: boolean }
): Promise<void>

export {}
