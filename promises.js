const { run, stagesOf } = require('./lib/pipeline')
const finishedCallback = require('./lib/finished')
const { isStream } = require('./lib/helpers')

exports.pipeline = function pipeline(...args) {
  if (args.length > 0 && args[args.length - 1] === undefined) args.pop()
  const opts = isOptions(args[args.length - 1]) ? args.pop() : null

  return new Promise((resolve, reject) => {
    run(stagesOf(args), opts, (err, value) => {
      if (err) reject(err)
      else resolve(value)
    })
  })
}

exports.finished = function finished(stream, opts) {
  return new Promise((resolve, reject) => {
    finishedCallback(stream, opts, (err) => {
      if (err) reject(err)
      else resolve()
    })
  })
}

// A web stream, or a writable that is not a stream, is still a stage rather
// than the options.
function isOptions(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    !isStream(value) &&
    typeof value[Symbol.iterator] !== 'function' &&
    typeof value[Symbol.asyncIterator] !== 'function' &&
    typeof value.getWriter !== 'function' &&
    typeof value.write !== 'function' &&
    !('readable' in value && 'writable' in value)
  )
}
