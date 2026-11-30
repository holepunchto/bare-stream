exports.from = function from(string) {
  return Buffer.from(string)
}

exports.toString = function toString(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes.toString()

  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString()
}
