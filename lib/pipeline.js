const { AbortController } = require('bare-abort-controller')
const StreamError = require('./errors')
const Readable = require('./readable')
const finished = require('./finished')
const { isStream } = require('./helpers')
const { isEnded } = require('./compat')
const { noop } = require('./async')

exports.pipeline = function pipeline(...args) {
  if (args.length > 0 && args[args.length - 1] === undefined) args.pop()
  const done = typeof args[args.length - 1] === 'function' ? args.pop() : null

  return run(stagesOf(args), null, done)
}

exports.run = run
exports.stagesOf = stagesOf

// The stages are given either as arguments or as a single array, so an array
// among other stages is an iterable source.
function stagesOf(args) {
  return args.length === 1 && Array.isArray(args[0]) ? args[0] : args
}

// Runs a pipeline of streams, iterables and functions. A function stage gets
// the iterable of the stage before it and returns the iterable for the stage
// after it, or, as the last stage, a promise for the result of the pipeline.
function run(stages, opts, done) {
  if (stages.length < 2) throw StreamError.INVALID_ARGUMENT('Pipeline requires at least 2 streams')

  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i]

    if (isStream(stage)) {
      if (i > 0 && !stage._writableState) {
        throw StreamError.INVALID_ARGUMENT('Pipeline stages after the first must be writable')
      }

      if (i < stages.length - 1 && !stage._readableState) {
        throw StreamError.INVALID_ARGUMENT('Pipeline stages before the last must be readable')
      }

      if (i > 0 && (stage.closed || stage.destroyed)) throw StreamError.UNABLE_TO_PIPE()
    } else if (
      typeof stage !== 'function' &&
      !(i === 0 ? isIterable(stage) : isStage(stage, i === stages.length - 1))
    ) {
      throw StreamError.INVALID_ARGUMENT('Pipeline stages must be streams or functions')
    }
  }

  const end = !opts || opts.end !== false
  const signal = opts ? opts.signal : undefined

  const streams = []
  const piped = []
  const consumed = []

  let controller = null
  let iterable = null
  let result = null
  let hasResult = false

  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i]

    if (isStage(stage, i === stages.length - 1)) {
      if (iterable !== null) {
        // A function stage read by a stream reports its own error, which a
        // function stage reading it could otherwise catch and recover from.
        const source = typeof stages[i - 1] === 'function' ? reportErrors(iterable) : iterable
        streams.push(Readable.from(source))
        piped.push(false)
        consumed.push(false)
        iterable = null
      }

      piped.push(streams.length > 0 && !consumed[streams.length - 1])
      consumed.push(false)
      streams.push(stage)
    } else if (typeof stage === 'function') {
      if (controller === null) controller = new AbortController()

      const options = { signal: controller.signal }

      let output

      if (i === 0) {
        output = stage(options)
      } else if (iterable !== null) {
        output = stage(iterable, options)
      } else {
        consumed[streams.length - 1] = true
        output = stage(streams[streams.length - 1], options)
      }

      if (i === stages.length - 1) {
        result = output
        hasResult = true
      } else if (isIterable(output)) {
        iterable = output
      } else {
        iterable = invalidReturnValue()
      }
    } else {
      iterable = stage
    }
  }

  const last = streams.length - 1
  const keepsLast = !end && !hasResult
  const completed = streams.map(() => false)
  const watched = streams.map((s, i) => !(i === last && keepsLast) && (piped[i] || !consumed[i]))

  let pending = watched.filter(Boolean).length + (hasResult ? 1 : 0)
  let error = null
  let value

  for (let i = 0; i <= last; i++) {
    const s = streams[i]

    if (piped[i]) streams[i - 1].pipe(s, i === last && keepsLast ? { end: false } : undefined)

    if (i === last && keepsLast) continue

    // Without a callback, nothing reports the error of the last stream, so the
    // pipeline only waits for it to close.
    if (i === last && done === null && !hasResult) {
      s.on('close', () => onfinished(i, s.errored || prematureClose(s)))
      continue
    }

    // A stream read by a function is not waited on, as the function may stop
    // reading it early. It is destroyed once the pipeline settles.
    if (watched[i]) {
      finished(s, { readable: i < last && !consumed[i], writable: piped[i] }, (err) =>
        onfinished(i, err)
      )
    }

    // A stream whose piped sides have completed can still fail the pipeline.
    s.on('error', (err) => {
      if (!isPrematureClose(err) && !isAbortError(err)) fail(err)
    })
  }

  // The pipeline settles outside the promise, so a throwing callback is
  // reported as uncaught rather than as a rejection.
  if (hasResult) {
    Promise.resolve(result).then(
      (v) => {
        value = v
        queueMicrotask(settle)
      },
      (err) => {
        fail(err)
        queueMicrotask(settle)
      }
    )
  }

  if (signal) {
    if (signal.aborted) onabort()
    else signal.addEventListener('abort', onabort)
  }

  return hasResult ? result : streams[last]

  function onabort() {
    fail(StreamError.OPERATION_ABORTED(signal.reason))
  }

  // A stream that finishes before the one piped into it has ended closed too
  // early, which not every pipe() reports.
  function onfinished(i, err) {
    if (!watched[i]) return
    watched[i] = false

    if (!err && piped[i] && isEnded(streams[i - 1]) === false) err = StreamError.PREMATURE_CLOSE()

    if (err) fail(err)
    else completed[i] = true

    settle()
  }

  function settle() {
    if (--pending > 0) return

    if (signal) signal.removeEventListener('abort', onabort)

    for (let j = 0; j <= last; j++) {
      if (consumed[j]) streams[j].destroy()
    }

    // Function stages may tie work to their signal, which must end with the
    // pipeline.
    abortStages()

    if (done !== null) {
      if (error === null) done(null, value)
      else done(error)
    }
  }

  // A kept last stream that a function stage tied to its signal is destroyed
  // by the abort, and the error is not left uncaught.
  function abortStages(reason) {
    if (controller === null || controller.signal.aborted) return

    const kept = keepsLast && !streams[last].destroyed ? streams[last] : null

    if (kept !== null) kept.on('error', noop)

    controller.abort(reason)

    if (kept === null) return

    if (kept.destroyed) kept.once('close', () => kept.off('error', noop))
    else kept.off('error', noop)
  }

  // The error of a function stage fails the pipeline directly, so that it wins
  // over a premature close its iteration caused upstream.
  async function* reportErrors(iterable) {
    try {
      yield* iterable
    } catch (err) {
      fail(err)
      throw err
    }
  }

  // A stream whose piped sides have completed is left alone.
  function fail(err) {
    if (error !== null) {
      if (isPrematureClose(error) && !isPrematureClose(err)) error = err
      return
    }

    error = err

    abortStages(err)

    for (let j = 0; j <= last; j++) {
      if (!completed[j] && !(j === last && keepsLast)) destroy(streams[j], err)
    }

    // A stage that cannot be destroyed may never close, so it is not waited on.
    for (let j = 0; j <= last; j++) {
      if (typeof streams[j].destroy !== 'function') onfinished(j, null)
    }
  }
}

function isIterable(value) {
  return (
    value !== null &&
    value !== undefined &&
    (typeof value[Symbol.asyncIterator] === 'function' ||
      typeof value[Symbol.iterator] === 'function')
  )
}

// The last stage may also be a writable that is not a stream, such as an HTTP
// response.
function isStage(value, last) {
  if (isStream(value)) return true

  return (
    last &&
    typeof value === 'object' &&
    value !== null &&
    typeof value.write === 'function' &&
    typeof value.end === 'function' &&
    typeof value.on === 'function'
  )
}

// A last stage that is not a stream may have no way to be destroyed.
function destroy(stream, err) {
  if (typeof stream.destroy === 'function') stream.destroy(err)
}

// Node.js streams are destroyed with an AbortError when a function stage stops
// reading them early.
function isAbortError(err) {
  return typeof err === 'object' && err !== null && err.name === 'AbortError'
}

function isPrematureClose(err) {
  return typeof err === 'object' && err !== null && err.code === 'PREMATURE_CLOSE'
}

async function* invalidReturnValue() {
  throw StreamError.INVALID_ARGUMENT('Pipeline function stages must return an iterable')
}

function prematureClose(stream) {
  return stream.writableFinished === false ? StreamError.PREMATURE_CLOSE() : null
}
