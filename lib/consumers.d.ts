import Buffer from 'bare-buffer'
import { Readable, ReadableLike } from '..'
import { ReadableStream } from './web'

/**
 * A stream or iterable to consume: a readable stream, such as a `bare-stream`, Node.js or
 * `streamx` readable, a web `ReadableStream`, or any iterable or async iterable.
 */
export type Consumable =
  Readable | ReadableLike | ReadableStream | AsyncIterable<unknown> | Iterable<unknown>

/**
 * Read `stream` to the end and decode it as UTF-8. String chunks are added as they are.
 * @param stream - The stream to consume.
 * @throws {TypeError} thrown if a chunk is not a string, an `ArrayBuffer` or a view of one.
 */
export function text(stream: Consumable): Promise<string>

/**
 * Read `stream` to the end and parse it as JSON, decoding it as with `text()`.
 * @param stream - The stream to consume.
 * @throws {SyntaxError} thrown if the text is not valid JSON.
 */
export function json(stream: Consumable): Promise<unknown>

/**
 * Read `stream` to the end and return its bytes. String chunks are encoded as UTF-8, and other
 * chunks that are not an `ArrayBuffer` or a view of one are converted to strings first.
 * @param stream - The stream to consume.
 */
export function bytes(stream: Consumable): Promise<Uint8Array>

/**
 * Read `stream` to the end and return its bytes as an `ArrayBuffer`, as with `bytes()`.
 * @param stream - The stream to consume.
 */
export function arrayBuffer(stream: Consumable): Promise<ArrayBuffer>

/**
 * Read `stream` to the end and return its bytes as a `Buffer`, as with `bytes()`. Runtimes without
 * `Buffer`, such as React Native, get a `Uint8Array` instead.
 * @param stream - The stream to consume.
 */
export function buffer(stream: Consumable): Promise<Buffer>
