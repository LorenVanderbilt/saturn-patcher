// Reads CHD disc images (version 5, as chdman's createcd makes them): the hunk map and the CD codecs cdlz (LZMA),
// cdzl (deflate) and cdfl (FLAC). Only the 2,352 bytes of each sector are unpacked; the subcode is skipped, and the
// error correction bytes aren't rebuilt (nothing here uses them). Checked against chdman by tools/test.js.
(function (root) {
  "use strict";

  // ---- raw deflate, all at once -----------------------------------------------------------------------------------
  var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097,
    6145, 8193, 12289, 16385, 24577];
  var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  function tree(lengths) {                      // canonical code: counts per length, symbols in order
    var count = new Uint16Array(16), offs = new Uint16Array(16), symbols = new Uint16Array(lengths.length), i;
    for (i = 0; i < lengths.length; i++) count[lengths[i]]++;
    count[0] = 0;
    for (i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
    for (i = 0; i < lengths.length; i++) if (lengths[i]) symbols[offs[lengths[i]]++] = i;
    return { count: count, symbols: symbols };
  }

  function inflate(src, out) {
    var at = 0, pos = 0, hold = 0, have = 0;
    function bits(n) {
      while (have < n) {
        if (at >= src.length) throw new Error("the packed data ends early");
        hold |= src[at++] << have; have += 8;
      }
      var v = hold & ((1 << n) - 1);
      hold >>>= n; have -= n;
      return v;
    }
    function symbol(t) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len < 16; len++) {
        code |= bits(1);
        var n = t.count[len];
        if (code - n < first) return t.symbols[index + code - first];
        index += n; first = (first + n) << 1; code <<= 1;
      }
      throw new Error("a bad code in the packed data");
    }
    var last, i;
    do {
      last = bits(1);
      var type = bits(2), lit, dist;
      if (type === 0) {
        hold = have = 0;
        var n = src[at] | src[at + 1] << 8; at += 4;
        out.set(src.subarray(at, at + n), pos); at += n; pos += n;
        continue;
      }
      if (type === 3) throw new Error("a bad block in the packed data");
      var lengths;
      if (type === 1) {
        lengths = new Uint8Array(288);
        for (i = 0; i < 288; i++) lengths[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
        lit = tree(lengths); dist = tree(new Uint8Array(30).fill(5));
      } else {
        var nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Uint8Array(19);
        for (i = 0; i < nc; i++) cl[ORDER[i]] = bits(3);
        var ct = tree(cl);
        lengths = new Uint8Array(nl + nd);
        for (i = 0; i < nl + nd;) {
          var s = symbol(ct), prev = 0, rep;
          if (s < 16) { lengths[i++] = s; continue; }
          if (s === 16) { prev = lengths[i - 1]; rep = 3 + bits(2); }
          else rep = s === 17 ? 3 + bits(3) : 11 + bits(7);
          while (rep--) lengths[i++] = prev;
        }
        lit = tree(lengths.subarray(0, nl)); dist = tree(lengths.subarray(nl));
      }
      for (;;) {
        var sym = symbol(lit);
        if (sym < 256) { out[pos++] = sym; continue; }
        if (sym === 256) break;
        sym -= 257;
        var len = LBASE[sym] + bits(LEXT[sym]), ds = symbol(dist), d = DBASE[ds] + bits(DEXT[ds]);
        if (d > pos || pos + len > out.length) throw new Error("bad packed data");
        while (len--) { out[pos] = out[pos - d]; pos++; }
      }
    } while (!last);
    return pos;
  }

  // ---- LZMA, raw (lc 3, lp 0, pb 2, no header), all at once ----------------------------------------------------------
  var PROBS = 1846 + (768 << 3), probs = new Uint16Array(PROBS);
  // where each group of probabilities starts (the LZMA SDK's order)
  var IS_REP = 192, IS_REP_G0 = 204, IS_REP_G1 = 216, IS_REP_G2 = 228, IS_REP0_LONG = 240, POS_SLOT = 432, SPEC_POS = 688,
      ALIGN = 802, LEN_CODER = 818, REP_LEN = 1332, LITERAL = 1846;

  function lzma(src, out) {
    var p = probs, at = 5, range = 0xFFFFFFFF, code = ((src[1] << 24) | (src[2] << 16) | (src[3] << 8) | src[4]) >>> 0;
    var size = out.length, pos = 0, state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0;
    p.fill(1024);

    function bit(i) {
      var v = p[i], bound = (range >>> 11) * v, b;
      if (code < bound) { range = bound; p[i] = v + ((2048 - v) >> 5); b = 0; }
      else { range -= bound; code -= bound; p[i] = v - (v >> 5); b = 1; }
      if (range < 16777216) { range = (range << 8) >>> 0; code = ((code << 8) | src[at++]) >>> 0; }
      return b;
    }
    function bits(base, n) {
      var m = 1;
      for (var i = 0; i < n; i++) m = m << 1 | bit(base + m);
      return m - (1 << n);
    }
    function reverse(base, n) {
      var m = 1, v = 0;
      for (var i = 0; i < n; i++) { var b = bit(base + m); m = m << 1 | b; v |= b << i; }
      return v;
    }
    function length(base, ps) {
      if (!bit(base)) return 2 + bits(base + 2 + (ps << 3), 3);
      if (!bit(base + 1)) return 10 + bits(base + 130 + (ps << 3), 3);
      return 18 + bits(base + 258, 8);
    }

    while (pos < size) {
      var ps = pos & 3, len;
      if (!bit((state << 4) + ps)) {
        var base = LITERAL + 768 * (pos ? out[pos - 1] >> 5 : 0), m = 1;
        if (state >= 7) {
          var mb = out[pos - rep0 - 1];
          do {
            var want = mb >> 7 & 1, got;
            mb <<= 1;
            got = bit(base + ((1 + want) << 8) + m);
            m = m << 1 | got;
            if (want !== got) break;
          } while (m < 256);
        }
        var R = range, C = code, A = at;        // (bit() written out, on local copies: most of the time goes here)
        while (m < 256) {
          var i = base + m, v = p[i], bound = (R >>> 11) * v;
          if (C < bound) { R = bound; p[i] = v + ((2048 - v) >> 5); m <<= 1; }
          else { R -= bound; C -= bound; p[i] = v - (v >> 5); m = m << 1 | 1; }
          if (R < 16777216) { R = (R << 8) >>> 0; C = ((C << 8) | src[A++]) >>> 0; }
        }
        range = R; code = C; at = A;
        out[pos++] = m;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }
      if (!bit(IS_REP + state)) {
        rep3 = rep2; rep2 = rep1; rep1 = rep0;
        len = length(LEN_CODER, ps);
        state = state < 7 ? 7 : 10;
        var slot = bits(POS_SLOT + (Math.min(len - 2, 3) << 6), 6);
        if (slot < 4) rep0 = slot;
        else {
          var n = (slot >> 1) - 1;
          rep0 = ((2 | slot & 1) << n) >>> 0;
          if (slot < 14) rep0 += reverse(SPEC_POS + rep0 - slot - 1, n);
          else {
            var direct = 0;
            for (var k = n - 4; k > 0; k--) {
              range >>>= 1;
              if (code >= range) { code -= range; direct = direct << 1 | 1; } else direct <<= 1;
              if (range < 16777216) { range = (range << 8) >>> 0; code = ((code << 8) | src[at++]) >>> 0; }
            }
            rep0 += (direct << 4) + reverse(ALIGN, 4);
          }
        }
      } else {
        if (!bit(IS_REP_G0 + state)) {
          if (!bit(IS_REP0_LONG + (state << 4) + ps)) {
            state = state < 7 ? 9 : 11;
            out[pos] = out[pos - rep0 - 1]; pos++;
            continue;
          }
        } else {
          var r;
          if (!bit(IS_REP_G1 + state)) r = rep1;
          else {
            if (!bit(IS_REP_G2 + state)) r = rep2;
            else { r = rep3; rep3 = rep2; }
            rep2 = rep1;
          }
          rep1 = rep0; rep0 = r;
        }
        len = length(REP_LEN, ps);
        state = state < 7 ? 8 : 11;
      }
      if (rep0 >= pos || pos + len > size) throw new Error("bad packed data");
      for (var from = pos - rep0 - 1; len; len--) out[pos++] = out[from++];
    }
  }

  // ---- FLAC frames (16-bit stereo, no file header), written as big-endian samples -------------------------------------
  function flac(src, out) {
    var at = 0, left = 8, pos = 0;              // (left: bits not yet read in src[at])
    function bits(n) {
      var v = 0;
      while (n > 0) {
        if (at >= src.length) throw new Error("the packed sound ends early");
        var take = Math.min(n, left);
        v = v * (1 << take) + (src[at] >> (left - take) & ((1 << take) - 1));
        left -= take; n -= take;
        if (!left) { left = 8; at++; }
      }
      return v;
    }
    function signed(n) { var v = bits(n), h = Math.pow(2, n - 1); return v >= h ? v - 2 * h : v; }
    function unary() { var n = 0; while (!bits(1)) n++; return n; }
    function residual(buf, order, size) {
      var wide = bits(2) === 1 ? 5 : 4, parts = 1 << bits(4), i = order;
      for (var k = 0; k < parts; k++) {
        var end = (size / parts) * (k + 1), rice = bits(wide);
        if (rice === (1 << wide) - 1) { var raw = bits(5); while (i < end) buf[i++] = raw ? signed(raw) : 0; }
        else while (i < end) { var q = unary(), u = q * (1 << rice) + bits(rice); buf[i++] = u & 1 ? -((u + 1) / 2) : u / 2; }
      }
    }
    var FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];
    function subframe(size, depth) {
      var buf = new Array(size), i, j;
      bits(1);
      var type = bits(6), wasted = bits(1) ? unary() + 1 : 0;
      depth -= wasted;
      if (type === 0) buf.fill(signed(depth));
      else if (type === 1) for (i = 0; i < size; i++) buf[i] = signed(depth);
      else {
        var order = type >= 32 ? type - 31 : type - 8, coef, shift = 0;
        if (order < 0 || (type < 32 && order > 4)) throw new Error("bad packed sound");
        for (i = 0; i < order; i++) buf[i] = signed(depth);
        if (type >= 32) {
          var prec = bits(4) + 1;
          shift = signed(5); coef = [];
          for (i = 0; i < order; i++) coef.push(signed(prec));
        } else coef = FIXED[order];
        residual(buf, order, size);
        var div = Math.pow(2, shift);
        for (i = order; i < size; i++) {
          var sum = 0;
          for (j = 0; j < order; j++) sum += coef[j] * buf[i - 1 - j];
          buf[i] += Math.floor(sum / div);
        }
      }
      if (wasted) for (i = 0; i < size; i++) buf[i] *= 1 << wasted;
      return buf;
    }
    while (pos < out.length) {
      if (bits(14) !== 0x3FFE) throw new Error("bad packed sound");
      bits(2);
      var bs = bits(4), rate = bits(4), ch = bits(4), depthCode = bits(3), b;
      bits(1);
      b = bits(8);                               // the frame's number, written as UTF-8 writes a character
      for (var more = 0x40; b & 0x80 && b & more; more >>= 1) bits(8);
      var size = bs === 1 ? 192 : bs < 6 ? 576 << (bs - 2) : bs === 6 ? bits(8) + 1 : bs === 7 ? bits(16) + 1 : 256 << (bs - 8);
      if (rate === 12) bits(8); else if (rate > 12) bits(16);
      bits(8);
      if (depthCode !== 4 && depthCode !== 0) throw new Error("bad packed sound");
      var l = subframe(size, ch === 9 ? 17 : 16), r = subframe(size, ch === 8 || ch === 10 ? 17 : 16);
      if (left < 8) { left = 8; at++; }
      at += 2;
      for (var i = 0; i < size && pos < out.length; i++) {
        var x = l[i], y = r[i];
        if (ch === 8) y = x - y;
        else if (ch === 9) x += y;
        else if (ch === 10) { var mid = x * 2 + (y & 1); x = (mid + y) / 2; y = (mid - y) / 2; }
        out[pos++] = x >> 8; out[pos++] = x; out[pos++] = y >> 8; out[pos++] = y;
      }
    }
  }

  // ---- the file -----------------------------------------------------------------------------------------------------
  async function bytes(blob, from, length) {
    return new Uint8Array(await blob.slice(from, from + length).arrayBuffer());
  }
  function u48(d, o) { return d.getUint16(o) * 4294967296 + d.getUint32(o + 2); }
  function u64(d, o) { return d.getUint32(o) * 4294967296 + d.getUint32(o + 4); }

  // The map of hunks: for each its kind (0-3 = packed with that codec, 4 = as it is, 5 = same as another hunk), where
  // it lies (or which hunk) and its length.
  async function readMap(blob, h) {
    if (h.map + 16 > blob.size) throw new Error("This CHD file is cut short.");
    var kind = new Uint8Array(h.hunks), offset = new Float64Array(h.hunks), length = new Uint32Array(h.hunks), i;
    if (!h.codecs[0]) {
      var plain = await bytes(blob, h.map, h.hunks * 4), pv = new DataView(plain.buffer);
      for (i = 0; i < h.hunks; i++) { kind[i] = 4; offset[i] = pv.getUint32(i * 4) * h.hunkBytes; length[i] = h.hunkBytes; }
      return { kind: kind, offset: offset, length: length };
    }
    var head = new DataView((await bytes(blob, h.map, 16)).buffer);
    var src = await bytes(blob, h.map + 16, head.getUint32(0)), cur = u48(head, 4);
    var lengthBits = head.getUint8(12), selfBits = head.getUint8(13), parentBits = head.getUint8(14), at = 0;
    function bits(n) {
      var v = 0;
      while (n--) { v = v * 2 + ((src[at >> 3] >> (7 - (at & 7))) & 1); at++; }
      return v;
    }
    var lens = [], histo = new Array(33).fill(0), codes = {}, start = 0;
    while (lens.length < 16) {
      var n = bits(4);
      if (n !== 1) { lens.push(n); continue; }
      n = bits(4);
      if (n === 1) lens.push(1);
      else for (var rep = bits(4) + 3; rep; rep--) lens.push(n);
    }
    lens.forEach(function (x) { histo[x]++; });
    for (i = 32; i > 0; i--) { var next = (start + histo[i]) >> 1; histo[i] = start; start = next; }
    lens.forEach(function (x, s) { if (x) codes[x * 65536 + histo[x]++] = s; });
    function symbol() {
      var v = 0;
      for (var len = 1; len <= 8; len++) {
        v = v << 1 | bits(1);
        var s = codes[len * 65536 + v];
        if (s !== undefined) return s;
      }
      throw new Error("This CHD file is damaged (its map).");
    }
    var last = 0, repeat = 0;
    for (i = 0; i < h.hunks; i++) {
      if (repeat) { kind[i] = last; repeat--; continue; }
      var t = symbol();
      if (t === 7) { kind[i] = last; repeat = 2 + symbol(); }
      else if (t === 8) { kind[i] = last; repeat = 18 + (symbol() << 4); repeat += symbol(); }
      else kind[i] = last = t;
    }
    var self = 0;
    for (i = 0; i < h.hunks; i++) {
      var k = kind[i];
      if (k < 5) {
        offset[i] = cur; length[i] = k < 4 ? bits(lengthBits) : h.hunkBytes;
        cur += length[i]; bits(16);
      } else if (k === 5) offset[i] = self = bits(selfBits);
      else if (k === 9 || k === 10) { if (k === 10) self++; kind[i] = 5; offset[i] = self; }
      else {
        if (k === 6) bits(parentBits);
        throw new Error("This CHD file needs another CHD (its parent) to be read. Use a CHD that's complete in itself.");
      }
    }
    return { kind: kind, offset: offset, length: length };
  }

  // Opens a CHD: {frames, read(first, count)}, read() giving count raw sectors of 2,352 bytes each.
  async function open(blob) {
    var b = await bytes(blob, 0, 124), d = new DataView(b.buffer), i;
    if (d.getUint32(12) !== 5) throw new Error("This CHD file is an old kind (version " + d.getUint32(12) +
      "). Remake it with a current chdman (chdman copy).");
    var h = { codecs: [], map: u64(d, 40), hunkBytes: d.getUint32(56), unit: d.getUint32(60) };
    for (i = 0; i < 4; i++) h.codecs.push(d.getUint32(16 + 4 * i) && String.fromCharCode.apply(null, b.subarray(16 + 4 * i, 20 + 4 * i)));
    if (h.unit !== 2448 || h.hunkBytes % 2448) throw new Error("This CHD file isn't of a CD.");
    h.hunks = Math.ceil(u64(d, 32) / h.hunkBytes);
    var odd = h.codecs.filter(function (c) { return c && ["cdlz", "cdzl", "cdfl"].indexOf(c) < 0; });
    var map = await readMap(blob, h), per = h.hunkBytes / 2448, ahead = null, aheadFrom = 0, lastHunk = -1, lastData = null;

    async function packed(from, length) {       // (read 4 MB at a time: far fewer trips to the disk)
      if (!ahead || from < aheadFrom || from + length > aheadFrom + ahead.length) {
        ahead = await bytes(blob, from, Math.max(length, 4194304)); aheadFrom = from;
      }
      return ahead.subarray(from - aheadFrom, from - aheadFrom + length);
    }
    async function hunk(n) {
      if (n === lastHunk) return lastData;
      var out = new Uint8Array(per * 2352), k = map.kind[n], i;
      if (k === 5) {
        if (map.offset[n] >= n) throw new Error("This CHD file is damaged (its map).");
        out = await hunk(map.offset[n]);
      } else {
        var src = await packed(map.offset[n], map.length[n]);
        if (src.length !== map.length[n]) throw new Error("This CHD file is cut short.");
        if (k === 4) for (i = 0; i < per; i++) out.set(src.subarray(i * 2448, i * 2448 + 2352), i * 2352);
        else {
          var codec = h.codecs[k];
          if (odd.indexOf(codec) >= 0) throw new Error("This CHD file is packed with \"" + codec + "\", which this page can't read. " +
            "Turn it into BIN/CUE with chdman extractcd and use that.");
          try {
            if (codec === "cdfl") flac(src, out);
            else {
              var skip = (per + 7) >> 3, wide = h.hunkBytes < 65536 ? 2 : 3, size = 0;
              for (i = 0; i < wide; i++) size = size << 8 | src[skip + i];
              (codec === "cdlz" ? lzma : inflate)(src.subarray(skip + wide, skip + wide + size), out);
            }
          } catch (e) { throw new Error("This CHD file is damaged: " + e.message + "."); }
        }
      }
      lastHunk = n; lastData = out;
      return out;
    }
    return {
      frames: h.hunks * per,
      read: async function (first, count) {
        var out = new Uint8Array(count * 2352);
        for (var done = 0; done < count;) {
          var f = first + done, n = Math.floor(f / per), in_ = f % per, take = Math.min(per - in_, count - done);
          if (n >= h.hunks) throw new Error("The disc image ends early.");
          out.set((await hunk(n)).subarray(in_ * 2352, (in_ + take) * 2352), done * 2352);
          done += take;
        }
        return out;
      }
    };
  }

  var api = { open: open, inflate: inflate };
  if (typeof module !== "undefined") module.exports = api;
  else root.CHD = api;
})(this);
