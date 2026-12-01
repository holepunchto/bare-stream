// The private fields and methods of a stream are keyed by symbols, so that
// those of a subclass never collide with them.
exports.kState = Symbol('bare.stream.state')
exports.kError = Symbol('bare.stream.error')
exports.kTransformData = Symbol('bare.stream.transform-data')
exports.kAfterTransform = Symbol('bare.stream.after-transform')
exports.kOtherSide = Symbol('bare.stream.other-side')
exports.kPendingWrite = Symbol('bare.stream.pending-write')
exports.kPendingFinal = Symbol('bare.stream.pending-final')
exports.kOnOtherEnd = Symbol('bare.stream.on-other-end')
exports.kOnOtherClose = Symbol('bare.stream.on-other-close')
exports.kFromStream = Symbol('bare.stream.from-stream')
