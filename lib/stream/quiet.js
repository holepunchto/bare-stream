// Web streams report errors through promises, so the streams they create only
// emit an error that someone listens for.
module.exports = function Quiet(Base) {
  return class Quiet extends Base {
    _emitError(err) {
      if (this.listenerCount('error') > 0) super._emitError(err)
    }
  }
}
