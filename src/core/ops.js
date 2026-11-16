/*
 * Shared operation logic for live collaboration. Used by the server (Node) and served
 * to the browser at /admin/assets/ops.js, so both sides apply operations identically.
 *
 * A path addresses a value inside a document: ['blocks', '<blockId>', 'data', 'items', 0, 'title'].
 * Inside arrays a segment matches an element's `id` first, then a numeric index.
 * Operations:
 *   { t: 'set',  path, v }            set a value
 *   { t: 'ins',  path, index, v }     insert into the array at path
 *   { t: 'del',  path, id }           remove from the array at path (by id or index)
 *   { t: 'move', path, id, index }    move inside the array at path
 *   { t: 'replace', v }               replace the whole document
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HemwebOps = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function seg(container, s) {
    if (s === '__proto__' || s === 'constructor' || s === 'prototype') throw new Error('Invalid path');
    if (Array.isArray(container)) {
      for (var i = 0; i < container.length; i++) if (container[i] && container[i].id !== undefined && String(container[i].id) === String(s)) return i;
      if (typeof s === 'number' || /^\d+$/.test(String(s))) return +s;
      return -1;
    }
    return s;
  }
  function get(obj, path) {
    var cur = obj;
    for (var i = 0; i < (path || []).length; i++) {
      if (cur == null || typeof cur !== 'object') return undefined;
      var k = seg(cur, path[i]);
      if (k === -1) return undefined;
      cur = cur[k];
    }
    return cur;
  }
  function parentOf(obj, path) {
    if (!path || !path.length) throw new Error('Empty path');
    var parent = get(obj, path.slice(0, -1));
    if (parent == null || typeof parent !== 'object') throw new Error('Path not found: ' + path.join('.'));
    var k = seg(parent, path[path.length - 1]);
    if (k === -1) throw new Error('Path not found: ' + path.join('.'));
    return { parent: parent, key: k };
  }
  function index(arr, id) {
    var k = seg(arr, id);
    if (k === -1 || k >= arr.length) throw new Error('Item not found');
    return k;
  }
  function apply(state, op) {
    if (!op || typeof op !== 'object') throw new Error('Invalid operation');
    switch (op.t) {
      case 'set': { var p = parentOf(state, op.path); p.parent[p.key] = clone(op.v); return state; }
      case 'ins': {
        var a = get(state, op.path);
        if (!Array.isArray(a)) throw new Error('Not a list');
        var i = Math.max(0, Math.min(a.length, op.index == null ? a.length : +op.index));
        a.splice(i, 0, clone(op.v));
        return state;
      }
      case 'del': { var d = get(state, op.path); if (!Array.isArray(d)) throw new Error('Not a list'); d.splice(index(d, op.id), 1); return state; }
      case 'move': {
        var m = get(state, op.path);
        if (!Array.isArray(m)) throw new Error('Not a list');
        var from = index(m, op.id), item = m.splice(from, 1)[0];
        m.splice(Math.max(0, Math.min(m.length, +op.index)), 0, item);
        return state;
      }
      case 'replace': return clone(op.v);
      default: throw new Error('Unknown operation ' + op.t);
    }
  }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function key(path) { return (path || []).join('.'); }
  // True when path a is equal to, or inside, path b (or the other way round)
  function overlaps(a, b) { var n = Math.min(a.length, b.length); for (var i = 0; i < n; i++) if (String(a[i]) !== String(b[i])) return false; return true; }
  return { get: get, apply: apply, clone: clone, key: key, overlaps: overlaps };
});
