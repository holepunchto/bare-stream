exports.readableKind = Symbol.for('bare.stream.classic.readable.kind')
exports.writableKind = Symbol.for('bare.stream.classic.writable.kind')
exports.duplexKind = Symbol.for('bare.stream.classic.duplex.kind')

// Streams from other copies of the module, and the variants of a class made by
// the mixins, are recognised by kind. Only the class that defines a kind checks
// by it, so a subclass keeps the ordinary check.
exports.hasInstance = function hasInstance(Class, value, kind) {
  if (!Object.hasOwn(Class, kind)) return Function.prototype[Symbol.hasInstance].call(Class, value)

  return typeof value === 'object' && value !== null && value[kind] === Class[kind]
}

exports.isKind = function isKind(value, Class, kind) {
  if (value instanceof Class) return true

  return typeof value === 'object' && value !== null && value[kind] === Class[kind]
}
