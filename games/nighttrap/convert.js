// Night Trap: the Saturn game's files and its video track, made in the page from the player's two 3DO discs. The same as nt-saturn's
// tools/saturn_game.py and saturn_video.py, which explain the formats (and rules.py, panel.py, sounds.py, pack.py, which they use); the
// patcher checks that everything comes out the same, byte for byte.
(function (root) {
  "use strict";
  var SECOND = 385 * 512, SLOT = 0x4000;        // a second of the 3DO's video; one of its 12 pictures with its sound
  var SECTOR = 2324, RAW = 2352, GAP = 150, FIRST = 1024, LIMIT = 100 * 60 * 75 - 150;
  var SCENES = { 1: 0x25100, 2: 0x24298 }, TIERS = { 1: 0x25718, 2: 0x247fc }, LIST = { 1: 0x27e9c, 2: 0x26c20 };
  var PHRASES = { 1: [0x28db0, 17], 2: [0x27830, 6] }, EFFECTS = [0x28ba0, 5];
  var ROOMS = { 1: 0x227000, 2: 0x1ea000 }, ROOM = 0x7398, MAPS = 0x168000, CELS = [0x124e00, 0x43000], CREDITS = 0x22866000;

  function view(d) { return new DataView(d.buffer, d.byteOffset, d.byteLength); }
  function join(parts) {
    var size = 0, at = 0, out;
    parts.forEach(function (p) { size += p.length; });
    out = new Uint8Array(size);
    parts.forEach(function (p) { out.set(p, at); at += p.length; });
    return out;
  }
  function u32s(w) { var d = new Uint8Array(w.length * 4), v = view(d); w.forEach(function (x, i) { v.setUint32(i * 4, x); }); return d; }
  function u16s(w) { var d = new Uint8Array(w.length * 2); for (var i = 0; i < w.length; i++) { d[2 * i] = w[i] >> 8; d[2 * i + 1] = w[i]; } return d; }

  // ---- what the 3DO program says (its tables; addresses are places in the file) -----------------------------------------
  function program(n, exe, dataSize) {
    var v = view(exe), word = function (a) { return v.getUint32(a); }, names = {}, o, a, i;
    for (o = 0; o < word(0x14); o += 4) {                  // each function's name lies before it
      var k = exe[o + 3];
      if (exe[o] !== 255 || exe[o + 1] || exe[o + 2] || k < 4 || k > 0x40 || k > o) continue;
      var s = String.fromCharCode.apply(null, exe.subarray(o - k, o)).replace(/\0+$/, "");
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) names[o + 4] = s;
    }
    var scenes = [], rows = [], steps = [], before = -1, gap = 0;
    for (a = SCENES[n]; ; a += 12) {
      var at = word(a) * 2048, size = word(a + 4), t = word(a + 8);
      if (!size || size % 0x200 || at + size > dataSize || t > 60 * 720) break;
      scenes.push({ entry: a, at: at, size: size, t: t });
    }
    for (a = TIERS[n]; ; a += 36) {                        // the timetable
      var end = word(a + 32);
      if (end < before || end > 60 * 720) break;
      rows.push({ head: exe.subarray(a, a + 8), scenes: [0, 4, 8, 12].map(function (i) { return word(a + 16 + i); }), end: end });
      before = end;
    }
    for (a = LIST[n]; a + 4 <= exe.length && gap <= 6; a += 4) {           // the rules
      var x = word(a);
      if (names[x]) { steps.push([names[x], []]); gap = 0; } else { steps[steps.length - 1][1].push(x); gap++; }
    }
    if (gap) steps[steps.length - 1][1].splice(-gap);
    function entries(a, n) { var out = []; for (var i = 0; i < n; i++) out.push([word(a + 12 * i) * 2048, word(a + 12 * i + 4)]); return out; }
    function still(name) {                                 // the picture a routine shows: its one address in the list of them
      for (var f in names) if (names[f] === name) break;
      for (var p = +f; p < +f + 80; p += 4) {
        var w = word(p);
        if ((w & 0xff7f0000) >>> 0 !== 0xe51f0000) continue;
        var e = word(p + 8 + (w & 0xfff) * (w >>> 23 & 1 ? 1 : -1));
        if (e > 0x20000 && e < exe.length - 12 && word(e + 4) === ROOM) return word(e) * 2048;
      }
      throw new Error("A picture wasn't found in the 3DO program.");
    }
    return { word: word, scenes: scenes, rows: rows, steps: steps, still: still, phrases: entries.apply(null, PHRASES[n]),
             effects: n === 1 ? entries.apply(null, EFFECTS) : null };
  }

  // ---- the video --------------------------------------------------------------------------------------------------------
  // The codes a picture is made of: "r" repeat, else [kind, size, bytes that follow]. Only how long each is: that gives a picture's length.
  var CODES = [], KIND = new Uint8Array(256), PART = new Uint8Array(256), BYTES = new Uint8Array(256);
  ("b d4a b d42*5 d26 d1a*2 d1c d42*4 d28 d2a d18 d1a*2 d2e d1c d2c d18 d16 d2e d2c d14 d2c*2 d2a d2k d2i*2 d2g d2i d2g*2 d2e d2i d2g*2 d2e d2g d2e*2 d2c d1i d1g*2 d1e d1g d1e*2 d1c d1g d1e*2 d1c d1e d1c*2 d1a d42*27 s40 s20 s10 b*34 r*128").split(" ").forEach(function (c) { for (var n = +c.split("*")[1] || 1; n--;) CODES.push(c.split("*")[0]); });
  CODES.forEach(function (c, i) {                          // kind, size, bytes: one character each, the last in base 36
    KIND[i] = { b: 0, d: 1, s: 1, r: 2 }[c[0]];
    PART[i] = +c[1] || 0; BYTES[i] = parseInt(c[2] || "0", 36);
  });
  function pictureLength(d, from, to) {                    // without the filling after it; 0: broken (one on the 3DO's disc 2 is)
    var p = from + 12 + 2 * d[from + 9], left = d[from + 10] * d[from + 11], bad = false;
    function part() {
      if (p >= to || KIND[d[p]] !== 1) { bad = true; return 4; }
      var size = PART[d[p]];
      p += 1 + BYTES[d[p]];
      return size;
    }
    while (left > 0 && !bad) {
      var times = 1;
      if (p >= to) return 0;
      if (KIND[d[p]] === 2) { times = (d[p] & 0x7f) + 2; p++; }
      var size = part();
      if (size !== 4) for (var half = 0; half < 2; half++) {
        if (half) size = part();
        if (size === 1) part();
      }
      left -= times;
    }
    return bad || p > to ? 0 : p - from;
  }

  // Writes the second track: Mode 2 Form 2 sectors, with sync, address and kind. T.out(piece) takes the finished pieces.
  function Track(out) {
    var CHUNK = 2048, buf = new Uint8Array(CHUNK * RAW), n = 0, inBuf = 0, fill = 0;       // n: sectors begun and finished; fill: bytes in the one open
    function bcd(v) { return Math.floor(v / 10) << 4 | v % 10; }
    function finish() {
      var at = inBuf * RAW, m = n + FIRST + 150, i;
      if (FIRST + n >= LIMIT) throw new Error("The video came out too long. Please report this.");
      for (i = 1; i < 11; i++) buf[at + i] = 255;
      buf[at + 12] = bcd(Math.floor(m / 4500)); buf[at + 13] = bcd(Math.floor(m / 75) % 60); buf[at + 14] = bcd(m % 75); buf[at + 15] = 2;
      buf[at + 18] = buf[at + 22] = 0x20;
      n++; inBuf++; fill = 0;
      if (inBuf === CHUNK) flush();
    }
    function flush() { if (inBuf) out(buf.subarray(0, inBuf * RAW)); buf = new Uint8Array(CHUNK * RAW); inBuf = 0; }
    var T = {
      add: function (d) {                                  // gives its place in the video: bytes from the track's start
        var place = (n - GAP) * SECTOR + fill;
        for (var i = 0; i < d.length;) {
          var k = Math.min(SECTOR - fill, d.length - i);
          buf.set(d.subarray(i, i + k), inBuf * RAW + 24 + fill);
          fill += k; i += k;
          if (fill === SECTOR) finish();
        }
        return place;
      },
      whole: function () { if (fill) finish(); },
      empty: function (k) { while (k--) finish(); },
      end: function () { T.whole(); T.empty(Math.min(150, LIMIT - 1 - FIRST - n)); flush(); }
    };
    T.empty(GAP);
    return T;
  }

  // One scene into the track: {places: each second's (and the end), pictures, crc}
  async function scene(read, at, size, track, crc, tick) {
    var places = [], pictures = 0, sum = 0, over = false, last = 0;
    for (var s = 0; s * SECOND < size && !over; s += 8) {
      var d = await read(at + s * SECOND, Math.min(8 * SECOND, size - s * SECOND));
      for (var k = 0; k < 8 && !over; k++) {
        var base = k * SECOND, parts = [], ends = [], total = 536;
        for (var i = 0; i < 12; i++) {
          var o = base + 0x200 + i * SLOT;
          if (o + SLOT > d.length || d[o] !== 0x81) { over = true; break; }
          var a = o + 4 + (d[o + 2] << 8 | d[o + 3]), m = d[a] === 0xa2 ? 4 + (d[a + 2] << 8 | d[a + 3]) : 0, n = pictureLength(d, o, a), pic;
          if (n) { pic = d.slice(o, o + n); pic[2] = n - 4 >> 8; pic[3] = n - 4; } else pic = d.subarray(o, a);
          parts.push(pic, d.subarray(a, a + m), new Uint8Array((4 - (pic.length + m) % 4) % 4));
          total += pic.length + m + parts[parts.length - 1].length;
          ends.push(total / 4); pictures++;
        }
        if (!ends.length) break;
        while (ends.length < 12) ends.push(ends[ends.length - 1]);
        var whole = join([u16s(ends), d.subarray(base, base + 512)].concat(parts));
        places.push(track.add(whole)); last = whole.length; sum = crc(whole, sum);
      }
      await tick(d.length);
    }
    places.push(places[places.length - 1] + last);
    return { places: places, pictures: pictures, crc: sum };
  }

  // ---- the panel's pictures (3DO cels) -------------------------------------------------------------------------------------
  function cels(d) {                                       // [{w, h, px}]: 0 = see-through, 0x8000 | RGB555 as the 3DO has it
    var v = view(d), p = 0, out = [];
    function tag(p) { return p + 4 <= d.length ? String.fromCharCode(d[p], d[p + 1], d[p + 2], d[p + 3]) : ""; }
    while (tag(p) !== "CCB ") p++;
    while (tag(p) === "CCB ") {
      var flags = v.getUint32(p + 12), pre0 = v.getUint32(p + 64), w = v.getUint32(p + 72), h = v.getUint32(p + 76), part = {};
      p += v.getUint32(p + 4) + 3 & ~3;
      while (tag(p) === "PLUT" || tag(p) === "PDAT") { var n = v.getUint32(p + 4); part[tag(p)] = d.subarray(p + 8, p + n); p += n + 3 & ~3; }
      var data = part.PDAT, bpp = [0, 1, 2, 4, 6, 8, 16, 0][pre0 & 7], px = new Uint16Array(w * h), x, y;
      if (!(flags & 0x400000)) data = data.subarray(8);
      if (flags & 0x200) unpack(data, w, h, bpp, part.PLUT, px);
      else for (y = 0; y < h; y++) for (x = 0; x < w; x++) {               // two lines side by side: upper, lower, upper...
        var i = ((y >> 1) * w * 2 + x * 2 + (y & 1)) * 2, c = data[i] << 8 | data[i + 1];
        px[y * w + x] = c & 0x7fff || flags & 0x20 ? c | 0x8000 : 0;
      }
      out.push({ w: w, h: h, px: px });
    }
    return out;
  }
  function unpack(d, w, h, bpp, plut, px) {
    var p = 0, pos, lenbits = bpp < 8 ? 8 : 16;
    function take(n) { var v = 0; while (n--) { v = v << 1 | d[pos >> 3] >> 7 - (pos & 7) & 1; pos++; } return v; }
    function colour() { var i = 4 + 2 * (take(bpp) & 31); return (i + 1 < plut.length ? plut[i] << 8 | plut[i + 1] : 0) | 0x8000; }
    for (var y = 0; y < h; y++) {
      pos = p * 8;
      var size = (take(lenbits) & 0x3ff) + 2, end = (p + size * 4) * 8, x = 0;
      while (pos + 2 <= end && x < w) {
        var t = take(2), n, c;
        if (!t) break;
        n = take(6) + 1;
        if (t === 3) c = colour();
        for (; n--; x++) { var v = t === 1 ? colour() : t === 3 ? c : 0; if (x < w) px[y * w + x] = v; }
      }
      p += size * 4;
    }
  }
  function saturn(c) { return 0x8000 | (c & 31) << 10 | c & 0x3e0 | c >> 10 & 31; }

  // [{x, y, w, h, px}]: the rectangles to copy over the panel, in main.c's order
  function sprites(cel, cel2) {
    var back = cel[12], out = [], i;
    function over(n, x, y, w, h) {
      var c = n === null ? null : cel[n];
      if (c) { w = c.w; h = c.h; }
      var px = new Uint16Array(w * h);
      for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) px[j * w + i] = c && c.px[j * w + i] || back.px[(y + j) * back.w + x + i] || 0x8000;
      out.push({ x: x, y: y, w: w, h: h, px: px });
      return px;
    }
    function bx(i) { return 18 + 28 * (i & 3); }
    function hint(i, lit) {                                // the lights under the switches: lit ones are the Saturn version's
      var px = over(null, 266 + 8 * (i & 3), i < 4 ? 199 : 216, 5, 5);
      if (lit) "0121013431245421343101210".split("").forEach(function (b, k) {
        var c = [0, [0, 2, 12], [0, 4, 18], [3, 12, 31], [8, 18, 31], [24, 29, 31]][b];
        if (c) px[k] = 0x8000 | c[0] << 10 | c[1] << 5 | c[2];
      });
    }
    for (i = 0; i < 12; i++) over(i, 201, 189);
    [15, 45, 56, 44, 43, 13].forEach(function (n) { over(n, 202, 179); });
    over(null, 202, 168, 38, 10); over(14, 202, 169);
    for (i = 0; i < 10; i++) over(16 + i, 270, 175);
    for (i = 0; i < 10; i++) over(46 + i, 243, 203);
    for (i = 0; i < 8; i++) over(null, bx(i), i < 4 ? 166 : 196, 26, 26);
    for (i = 0; i < 8; i++) over(26 + i, bx(i), i < 4 ? 167 : 196);
    for (i = 0; i < 8; i++) over(35 + i, 135, 168);
    for (i = 0; i < 8; i++) over(null, bx(i) + 3, i < 4 ? 192 : 221, 4, 4);
    for (i = 0; i < 8; i++) over(34, bx(i) + 3, i < 4 ? 192 : 221);
    over(null, 19, 164, 241, 60); over(62, 19, 164); over(null, 243, 213, 10, 7); over(60, 157, 180); over(61, 68, 199); over(59, 148, 180);
    for (i = 0; i < 8; i++) hint(i, false);
    for (i = 0; i < 8; i++) hint(i, true);
    [[cel, 139, 180], [cel2, 147, 188]].forEach(function (d) {    // 102: INSERT DISC 2 (from disc 1), 103: INSERT DISC 1 (from disc 2)
      var c = d[0][58], px = new Uint16Array(c.w * c.h);
      for (var k = 0; k < px.length; k++) px[k] = c.px[k] || 0x8000;
      out.push({ x: d[1], y: d[2], w: c.w, h: c.h, px: px });
    });
    return out;
  }

  // ---- the sounds ----------------------------------------------------------------------------------------------------------
  function looped(d, size) {                               // to repeat for ever: the end goes over into what comes before the start
    var fade = 3780, out = d.slice(fade, fade + size);
    function at(a, i) { return a[i] > 127 ? a[i] - 256 : a[i]; }
    function round(v) { var f = Math.floor(v), r = v - f; return r > 0.5 || (r === 0.5 && f % 2) ? f + 1 : f; }
    for (var i = 0; i < fade; i++) {
      var a = (i + 0.5) / fade * Math.PI / 2, k = size - fade + i;
      out[k] = Math.max(-128, Math.min(127, round(at(out, k) * Math.cos(a) + at(d, i) * Math.sin(a)))) & 255;
    }
    return out;
  }

  // ---- the rules, in the Saturn program's numbers ----------------------------------------------------------------------------
  var OWN = /^(reset|enable|disable)\d$/, STILL = { dr: 5, en: 6, ki: 3, h2: 7, bd: 8, ba: 9, lr: 4 };
  function rules(n, P, ops, number, place) {
    var w = [];
    P.steps.forEach(function (s) {
      var name = s[0], v = s[1];
      if (name.indexOf("_still_") >= 0) { v = [STILL[name.slice(0, 2)], place[n + ":" + P.still(name)]]; name = "still"; }
      else if (OWN.test(name)) { v = [+name.slice(-1)]; name = name.slice(0, -1); }
      else if (name === "setcode1") v = [n === 1 ? 0 : 3];
      else if (name === "pg3tst1") v = [P.word(0x24384)];
      else if (name === "adjustTiers") v = [0, 4, 8, 12].map(function (i) { return number[P.word(0x2726c + i)]; });
      w.push(ops.indexOf(name) | v.length << 8);
      v.forEach(function (x) { w.push(x); });
    });
    return u32s(w);
  }

  // ---- all of it -------------------------------------------------------------------------------------------------------------
  // src: {1: {disc, files}, 2: ...}; tools: {crc, readFile, out(piece of the video)}. Returns {NAME: bytes} for the first track.
  async function convert(D, src, tools, progress) {
    var P = {}, read = {}, size = {}, n, done = 0, all = 0;
    for (n = 1; n <= 2; n++) (function (n) {
      var f = src[n].files["/disc" + n + "data.bin"];
      size[n] = f.size;
      read[n] = async function (at, length) { return tools.readFile(src[n].disc, f, length, at); };
    })(n);
    for (n = 1; n <= 2; n++) P[n] = program(n, await tools.readFile(src[n].disc, src[n].files["/launchme"]), size[n]);

    // the video: the maps, the code phrases, the rules' pictures (each from a sector's start); the scenes; the credits
    var track = Track(tools.out), place = {}, L = [], i;
    for (i = 0; i < 8; i++) L.push([1, MAPS + i * 0x4000, 0x4000]);
    for (n = 1; n <= 2; n++) P[n].phrases.forEach(function (p) { L.push([n, p[0], p[1]]); });
    for (n = 1; n <= 2; n++) {
      var seen = {};
      P[n].steps.forEach(function (s) { if (s[0].indexOf("_still_") >= 0) seen[P[n].still(s[0])] = 1; });
      Object.keys(seen).map(Number).sort(function (a, b) { return a - b; }).forEach(function (a) { L.push([n, a, ROOM]); });
    }
    for (i = 0; i < L.length; i++) {
      var e = await read[L[i][0]](L[i][1], L[i][2]);
      if (tools.crc(e) !== D.extras[i]) throw damaged(L[i][0]);
      place[L[i][0] + ":" + L[i][1]] = track.add(e); track.whole();
    }
    var jobs = [], scenes = {};
    for (n = 1; n <= 2; n++) P[n].scenes.map(function (s, i) { return { key: n + ":" + i, n: n, at: s.at, size: s.size }; })
      .sort(function (a, b) { return a.at - b.at; }).forEach(function (j) { if (!D.same[j.key]) jobs.push(j); });
    jobs.push({ key: "credits", n: 1, at: CREDITS, size: size[1] - CREDITS });
    jobs.forEach(function (j) { all += j.size; });
    async function tick(k) { done += k; progress(Math.min(1, done / all)); await new Promise(function (go) { setTimeout(go, 0); }); }
    for (i = 0; i < jobs.length; i++) {
      var j = jobs[i], r = await scene(read[j.n], j.at, j.size, track, tools.crc, tick);
      if (r.crc !== D.scenes[i]) throw damaged(j.n);
      scenes[j.key] = r;
    }
    for (var k in D.same) scenes[k] = scenes[D.same[k]];
    track.end();

    // GAME.DAT, GAME2.DAT
    var names = { reset: 1, enable: 1, disable: 1, still: 1 }, files = {}, cel = cels(await read[1](CELS[0], CELS[1]));
    for (n = 1; n <= 2; n++) P[n].steps.forEach(function (s) { if (!OWN.test(s[0]) && s[0].indexOf("_still_") < 0) names[s[0]] = 1; });
    var ops = Object.keys(names).sort();
    async function lists(n) {
      var number = {}, S = [], W = [], R = [], Q = [], stills = [];
      function one(r, t) { S.push(W.length, r.pictures, t); r.places.forEach(function (p) { W.push(p); }); }
      P[n].scenes.forEach(function (s, i) { number[s.entry] = i; one(scenes[n + ":" + i], s.t); });
      one(scenes.credits, 0);
      P[n].rows.forEach(function (r) {
        R.push(r.head, new Uint8Array(r.scenes.map(function (a) { return a in number ? number[a] : 255; })), u16s([Math.min(r.end, 0xffff), 0]));
      });
      P[n].phrases.forEach(function (p) { Q.push(place[n + ":" + p[0]], p[1]); });
      for (var i = 0; i < 8; i++) stills.push(await read[n](ROOMS[n] + i * 0x7800, ROOM));
      return { S: u32s(S), R: join(R), L: rules(n, P[n], ops, number, place), Q: u32s(Q), W: u32s(W), b: join(stills) };
    }
    function head(tag, x, sprites, heads, pix) {
      var a = 48, c = a + x.S.length, e = c + x.R.length, q = e + x.L.length, p = q + x.Q.length, still = p + heads.length + pix.length;
      return join([new Uint8Array([78, 84, 71, tag]), u32s([x.S.length / 12, x.R.length / 16, sprites, a, c, sprites ? p : 0, still, e, x.L.length / 4, q,
        still + x.b.length]), x.S, x.R, x.L, x.Q, heads, pix, x.b, x.W]);
    }
    var one = await lists(1), two = await lists(2), sp = sprites(cel, cels(await read[2](CELS[0], CELS[1]))), heads = [], pix = [], at = 0;
    var first = 48 + one.S.length + one.R.length + one.L.length + one.Q.length + 12 * sp.length;
    sp.forEach(function (s) {
      var d = u16s(s.px.map(saturn));
      heads.push(u16s([s.x, s.y, s.w, s.h]), u32s([first + at]));
      pix.push(d, new Uint8Array((4 - d.length % 4) % 4)); at += d.length + 3 & ~3;
    });
    files["GAME.DAT"] = head(49, one, sp.length, join(heads), join(pix));
    files["GAME2.DAT"] = head(50, two, 0, new Uint8Array(0), new Uint8Array(0));

    // PANEL.DAT: the panel without the video's place
    var panel = [], back = cel[12];
    for (var y = 0; y < back.h; y++) {
      var l = back.px.slice(y * back.w, (y + 1) * back.w).map(saturn);
      if (y < 16 || y > 159) panel.push(u16s(l)); else panel.push(u16s(l.subarray(0, 24)), u16s(l.subarray(296)));
    }
    files["PANEL.DAT"] = join(panel);

    // SOUND.DAT
    var sound = new Uint8Array(3 * 65536), E = P[1].effects;
    for (i = 0; i < 2; i++) {
      var s = looped(await read[1](E[i][0], E[i][1]), [52920, 65534][i]);
      sound.set(s, i * 65536); sound.set(s.subarray(0, 65536 - s.length), i * 65536 + s.length);
    }
    var fx = [[3, 0], [2, 0x3000], [4, 0x3400]];
    for (i = 0; i < 3; i++) sound.set(await read[1](E[fx[i][0]][0], E[fx[i][0]][1]), 2 * 65536 + fx[i][1]);
    files["SOUND.DAT"] = sound;
    return files;
  }
  function damaged(n) {
    return new Error("Part of your disc " + n + " image is damaged (it doesn't match the original disc). Try another copy, or dump your disc again.");
  }

  convert.discs = 2;
  if (typeof module !== "undefined") module.exports = convert;
  else (root.CONVERT = root.CONVERT || {}).nighttrap = convert;
})(this);
