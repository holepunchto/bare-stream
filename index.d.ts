import { AbortSignal } from 'bare-abort-controller'

import * as stream from './lib/stream'
import { ReadableStream, WritableStream, CustomQueuingStrategy } from './lib/web'

import {
  StreamEvents,
  StreamOptions,
  StreamCallback,
  StringEncoding,
  ReadableEvents,
  ReadableOptions,
  WritableEvents,
  WritableOptions,
  WritableLike,
  ReadableLike,
  DuplexEvents,
  DuplexOptions,
  TransformEvents,
  TransformOptions,
  TransformCallback,
  PipeOptions
} from './lib/stream'

declare class Stream<M extends StreamEvents = StreamEvents> extends stream.Stream<M> {}

interface ReadableFromWebOptions {
  encoding?: StringEncoding
  highWaterMark?: number
  objectMode?: boolean
  signal?: AbortSignal
}

/** A `Readable` that can also be converted to and from a web `ReadableStream`. */
declare class Readable<M extends ReadableEvents = ReadableEvents> extends stream.Readable<M> {
  /** @inheritDoc */
  static from(
    data: unknown | Iterable<unknown> | AsyncIterable<unknown>,
    opts?: ReadableOptions
  ): Readable

  /**
   * Create a `Readable` that reads from a web `ReadableStream`, locking it. Destroying the
   * `Readable` cancels the web stream.
   * @param readableStream - The web `ReadableStream` to read from.
   */
  static fromWeb(readableStream: ReadableStream, opts?: ReadableFromWebOptions): Readable

  /**
   * Convert a readable stream into a web `ReadableStream`. Other readable streams, such as Node.js
   * and `streamx` streams, are read through their events, and other async iterables through their
   * async iterator.
   *
   * A `bare-stream` readable shares its buffer with the web stream, so it belongs to the web stream
   * from then on. Reading it in other ways at the same time, such as with `pipe()`, a `data`
   * listener or `read()`, takes chunks away from the web stream.
   * @param readable - The stream to convert.
   * @param opts - Set `strategy` to give the web stream a queue of its own with that queuing
   *   strategy, rather than sharing the buffer of a `bare-stream` readable.
   */
  static toWeb(
    readable: stream.Readable | ReadableLike | AsyncIterable<unknown>,
    opts?: ReadableToWebOptions
  ): ReadableStream
}

interface ReadableToWebOptions {
  strategy?: CustomQueuingStrategy
}

interface WritableFromWebOptions {
  highWaterMark?: number
  objectMode?: boolean
  signal?: AbortSignal
}

/** A `Writable` that can also be converted to and from a web `WritableStream`. */
declare class Writable<M extends WritableEvents = WritableEvents> extends stream.Writable<M> {
  /**
   * Create a `Writable` that writes to a web `WritableStream`, locking it. Destroying the
   * `Writable` aborts the web stream.
   * @param writableStream - The web `WritableStream` to write to.
   */
  static fromWeb(writableStream: WritableStream, opts?: WritableFromWebOptions): Writable

  /**
   * Convert a writable stream into a web `WritableStream`. Other writable streams, such as Node.js
   * and `streamx` streams, are driven through their public API.
   * @param writable - The stream to convert.
   */
  static toWeb(writable: stream.Writable | WritableLike): WritableStream
}

interface DuplexFromWebOptions extends ReadableFromWebOptions, WritableFromWebOptions {
  /**
   * Whether the writable side stays open once the readable side has ended. When `false`, the
   * writable side is ended after `'end'`. Defaults to `false`.
   */
  allowHalfOpen?: boolean
}

/** A `Duplex` that can also be converted to and from a pair of web streams. */
declare class Duplex<M extends DuplexEvents = DuplexEvents> extends stream.Duplex<M> {
  /** @inheritDoc */
  static from(
    data: unknown | Iterable<unknown> | AsyncIterable<unknown>,
    opts?: DuplexOptions
  ): Duplex

  /**
   * Create a `Duplex` that reads from a web `ReadableStream` and writes to a web
   * `WritableStream`, locking both. Destroying the `Duplex` cancels and aborts them.
   */
  static fromWeb(
    pair: { readable: ReadableStream; writable: WritableStream },
    opts?: DuplexFromWebOptions
  ): Duplex

  /**
   * Convert a duplex stream into a pair of web `ReadableStream` and `WritableStream`.
   * @param duplex - The stream to convert.
   */
  static toWeb(duplex: stream.Duplex | (ReadableLike & WritableLike)): {
    readable: ReadableStream
    writable: WritableStream
  }
}

declare class Transform<M extends TransformEvents = TransformEvents> extends stream.Transform<M> {
  /** @inheritDoc */
  static from(
    data: unknown | Iterable<unknown> | AsyncIterable<unknown>,
    opts?: DuplexOptions
  ): Duplex
}

declare class PassThrough<M extends TransformEvents = TransformEvents> extends Transform<M> {}

type StreamErrorCode =
  | 'STREAM_DESTROYED'
  | 'WRITE_AFTER_END'
  | 'PUSH_AFTER_END'
  | 'UNSHIFT_AFTER_END'
  | 'UNABLE_TO_PIPE'
  | 'PREMATURE_CLOSE'
  | 'OPERATION_ABORTED'
  | 'UNKNOWN_ENCODING'
  | 'INVALID_ARGUMENT'

interface StreamError extends Error {
  readonly code: StreamErrorCode
}

declare class StreamError extends Error {
  static STREAM_DESTROYED(msg?: string): StreamError
  static WRITE_AFTER_END(msg?: string): StreamError
  static PUSH_AFTER_END(msg?: string): StreamError
  static UNSHIFT_AFTER_END(msg?: string): StreamError
  static UNABLE_TO_PIPE(msg?: string): StreamError
  static PREMATURE_CLOSE(msg?: string): StreamError
  static OPERATION_ABORTED(cause: unknown, msg?: string): StreamError
  static UNKNOWN_ENCODING(msg: string): StreamError
  static INVALID_ARGUMENT(msg: string): StreamError
}

/** A stream from `bare-stream`, Node.js or `streamx`. */
type StreamLike = stream.Stream | ReadableLike | WritableLike

type Pipeline<S extends stream.Writable | WritableLike> = [
  src: stream.Readable | ReadableLike,
  ...transforms: (stream.Duplex | (ReadableLike & WritableLike))[],
  dest: S
]

/**
 * A function stage of a pipeline. The first function stage returns an iterable; a later one takes
 * the iterable or stream of the stage before it and returns the next iterable, or, as the last
 * stage, a promise for the result of the pipeline. Its last argument is an object whose `signal`
 * is aborted once the pipeline settles, whether it succeeded or failed.
 */
type PipelineFunction = (...args: any[]) => unknown

/**
 * The first stage of a pipeline. Web streams are not stages, except a `ReadableStream` source,
 * which is read as an async iterable.
 */
type PipelineSource =
  stream.Readable | ReadableLike | Iterable<unknown> | AsyncIterable<unknown> | PipelineFunction

/** A stage of a pipeline between the first and the last. */
type PipelineTransform = stream.Duplex | (ReadableLike & WritableLike) | PipelineFunction

/** The last stage of a pipeline. */
type PipelineDestination = stream.Writable | WritableLike | PipelineFunction

/** A stage of a pipeline: a stream, an iterable source, or a function. */
type PipelineStage = PipelineSource | PipelineTransform | PipelineDestination

type PipelineCallback = (err: Error | null, value?: unknown) => void

declare namespace Stream {
  export {
    Stream,
    StreamEvents,
    StreamOptions,
    StreamCallback,
    StringEncoding,
    Readable,
    ReadableEvents,
    ReadableOptions,
    ReadableFromWebOptions,
    PipeOptions,
    Writable,
    WritableEvents,
    WritableOptions,
    WritableFromWebOptions,
    WritableLike,
    ReadableLike,
    Duplex,
    DuplexEvents,
    DuplexOptions,
    DuplexFromWebOptions,
    Transform,
    TransformEvents,
    TransformOptions,
    TransformCallback,
    PassThrough,
    StreamError as errors,
    StreamErrorCode,
    StreamLike,
    PipelineStage,
    PipelineSource,
    PipelineTransform,
    PipelineDestination,
    PipelineFunction
  }

  /**
   * Pipe a series of streams together, propagating errors and cleaning up on completion. Returns
   * the destination stream, or the result of a last function stage.
   * @param streams - A `Readable` source, zero or more `Duplex` transforms, and a `Writable`
   * destination. Any stage may also be a function, and the source may be an iterable.
   * @param cb - Called with an error, or with `null` and the result of a last function stage, once
   * the pipeline finishes or errors.
   * @throws {StreamError} thrown with `INVALID_ARGUMENT` if fewer than two stages are given, a stage
   * is not a stream, an iterable source or a function, or a stream cannot be read or written where
   * it is placed, and with `UNABLE_TO_PIPE` if a stream to pipe to is already closed or destroyed.
   */
  export function pipeline<S extends stream.Writable | WritableLike>(
    streams: Pipeline<S>,
    cb?: StreamCallback
  ): S

  export function pipeline<S extends stream.Writable | WritableLike>(...args: Pipeline<S>): S

  export function pipeline<S extends stream.Writable | WritableLike>(
    ...args: [...Pipeline<S>, cb: StreamCallback]
  ): S

  export function pipeline(
    stages: [PipelineSource, ...PipelineTransform[], PipelineDestination],
    cb?: PipelineCallback
  ): unknown

  export function pipeline(
    ...args: [PipelineSource, ...PipelineTransform[], stream.Writable | WritableLike]
  ): unknown

  export function pipeline(
    ...args: [PipelineSource, ...PipelineTransform[], PipelineDestination, PipelineCallback]
  ): unknown

  /**
   * Create a pair of linked `Duplex` streams. Data written to `a` is readable from `b` and vice
   * versa.
   * @param opts - Passed to both ends of the pair.
   */
  export function duplexPair(opts?: DuplexOptions): [Duplex, Duplex]

  /**
   * Invoke `cb` once `stream` has closed. Returns a function that detaches the listeners.
   * @param stream - The stream to wait on.
   * @param opts - Set `cleanup: true` to detach the listeners automatically once `cb` runs. Set
   * `readable: false` or `writable: false` to not wait for that side, in which case `cb` runs once
   * the other side ends or finishes rather than once the stream closes.
   * @param cb - Called with the stream's error, a `PREMATURE_CLOSE` error if the stream closed
   * before ending or finishing, or `null`.
   */
  export function finished(
    stream: StreamLike,
    opts: { cleanup?: boolean; readable?: boolean; writable?: boolean },
    cb: StreamCallback
  ): () => void

  export function finished(stream: StreamLike, cb: StreamCallback): () => void

  /**
   * @param stream - The stream to test.
   */
  export function isStream(stream: unknown): stream is Stream

  /**
   * Return `true` if `push(null)` has been called, but `end` has yet to be emitted.
   * @param stream - The stream to test.
   */
  export function isEnding(stream: Stream): boolean

  /**
   * Return `true` once `end` has been emitted.
   * @param stream - The stream to test.
   */
  export function isEnded(stream: Stream): boolean

  /**
   * Return `true` if `end()` has been called, but `finish` has yet to be emitted.
   * @param stream - The stream to test.
   */
  export function isFinishing(stream: Stream): boolean

  /**
   * Return `true` once `finish` has been emitted.
   * @param stream - The stream to test.
   */
  export function isFinished(stream: Stream): boolean

  /**
   * Return `true` once the stream has been read from, written to, or destroyed.
   * @param stream - The stream to test.
   */
  export function isDisturbed(stream: Stream): boolean

  /**
   * @param stream - The stream to test.
   */
  export function isErrored(stream: Stream): boolean

  /**
   * @param stream - The stream to test.
   */
  export function isReadable(stream: Stream): boolean

  /**
   * @param stream - The stream to test.
   */
  export function isWritable(stream: Stream): boolean

  /**
   * Return the error a stream was destroyed with, or `null`.
   * @param stream - The stream to inspect.
   */
  export function getStreamError(stream: Stream): Error | null

  /**
   * Destroy `stream` with an `OPERATION_ABORTED` error, caused by `signal.reason`, when `signal`
   * aborts. Returns `stream`.
   * @param signal - The `AbortSignal` that destroys `stream` on abort.
   * @param stream - The stream to destroy when `signal` aborts.
   */
  export function addAbortSignal<S extends Stream>(signal: AbortSignal, stream: S): S
}

export = Stream
