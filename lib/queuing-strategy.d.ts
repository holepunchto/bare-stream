export interface CustomQueuingStrategy {
  highWaterMark?: number
  /**
   * @param chunk - The chunk to measure.
   */
  size?: (chunk: unknown) => number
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
