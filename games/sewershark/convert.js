// Sewer Shark: the Saturn game's script, pictures and sounds, made in the page from the player's 3DO disc. The same as ss-saturn's
// tools/saturn_game.py, saturn_hud.py, saturn_sprites.py and saturn_sfx.py, which explain the formats; the patcher checks that
// every file comes out the same, byte for byte.
(function (root) {
  "use strict";
  var CELS = 0x2e82c;                           // the pictures are at the start of discdata.bin

  function Writer() {
    var parts = [], size = 0;
    return {
      u8: function () { this.bytes(arguments); },
      u16: function () { for (var i = 0; i < arguments.length; i++) this.bytes([arguments[i] >> 8, arguments[i]]); },
      u32: function () { for (var i = 0; i < arguments.length; i++) { var v = arguments[i]; this.bytes([v >>> 24, v >>> 16, v >>> 8, v]); } },
      text: function (s) { for (var i = 0; i < s.length; i++) this.bytes([s.charCodeAt(i)]); },
      bytes: function (b) { var u = Uint8Array.from(b); parts.push(u); size += u.length; },
      words: function (w) {
        var u = new Uint8Array(w.length * 2);
        for (var i = 0; i < w.length; i++) { u[2 * i] = w[i] >> 8; u[2 * i + 1] = w[i]; }
        parts.push(u); size += u.length;
      },
      size: function () { return size; },
      done: function () { var out = new Uint8Array(size), at = 0; parts.forEach(function (p) { out.set(p, at); at += p.length; }); return out; }
    };
  }
  function view(d) { return new DataView(d.buffer, d.byteOffset, d.byteLength); }

  // ---- the 3DO's pictures (cels) --------------------------------------------------------------------------------------
  function celSets(d) {
    var v = view(d), sets = [], cur = null;
    for (var o = 0; o < CELS;) {
      var tag = String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]), size = v.getUint32(o + 4);
      if (!size) break;
      if (tag === "CCB ") {
        var pre0 = v.getUint32(o + 64), pre1 = v.getUint32(o + 68);
        cur = { packed: !!(v.getUint32(o + 12) & 0x200), coded: !(pre0 & 0x10), bpp: [0, 1, 2, 4, 6, 8, 16][pre0 & 7], pre1: pre1,
                h: (pre0 >> 6 & 0x3ff) + 1, w: (pre1 & 0x7ff) + 1, plut: [], frames: [] };
        sets.push(cur);
      } else if (tag === "PLUT" && cur) {
        for (var i = 0, n = v.getUint32(o + 8); i < n; i++) cur.plut.push(v.getUint16(o + 12 + 2 * i));
      } else if (tag === "PDAT" && cur) cur.frames.push(d.subarray(o + 8, o + size));
      o += size;
    }
    return sets;
  }

  // One picture: px = colours as the 3DO has them (red 14-10, green 9-5, blue 4-0), p = its P bit, on = drawn at all.
  function cel(s, n) {
    var w = s.w, h = s.h, bpp = s.bpp, data = s.frames[n];
    var out = { w: w, h: h, px: new Uint16Array(w * h), p: new Uint8Array(w * h), on: new Uint8Array(w * h) };
    function put(x, y, v) {
      if (x >= w) return;
      var i = y * w + x;
      out.px[i] = s.coded && bpp <= 8 ? s.plut[v & (bpp >= 5 ? 31 : (1 << bpp) - 1)] || 0 : v & 0x7fff;
      out.p[i] = bpp === 6 ? v >> 5 & 1 : bpp === 16 ? v >> 15 : 0;
      out.on[i] = 1;
    }
    function reader(row, bit) {
      return function (k) {
        var v = 0;
        while (k--) { v = v << 1 | ((row[bit >> 3] || 0) >> (7 - (bit & 7)) & 1); bit++; }
        return v;
      };
    }
    var x, y, take;
    if (s.packed) {
      var o = 0;
      for (y = 0; y < h; y++) {
        var next = (bpp < 8 ? data[o] : (data[o] << 8 | data[o + 1]) & 0x3ff) + 2;
        take = reader(data.subarray(o, o + next * 4), bpp < 8 ? 8 : 16);
        for (x = 0; x < w;) {
          var type = take(2), run, v;
          if (!type) break;
          run = take(6) + 1;
          if (type === 1) while (run--) put(x++, y, take(bpp));
          else if (type === 2) x += run;
          else { v = take(bpp); while (run--) put(x++, y, v); }
        }
        o += next * 4;
      }
    } else {
      var offset = (bpp >= 8 ? s.pre1 >> 16 & 0x3ff : s.pre1 >>> 24) + 2, bytes = Math.max(((w * bpp + 31) >> 5) * 4, offset * 4);
      for (y = 0; y < h; y++) {
        take = reader(data.subarray(y * bytes, (y + 1) * bytes), 0);
        for (x = 0; x < w; x++) put(x, y, take(bpp));
      }
    }
    return out;
  }

  // ---- GAME.DAT: the script (event lists) and the scene menu, from Launchme ---------------------------------------------
  function game(D, exe) {
    var TABLE = 0x2113c, SCENES = 0x20de4, v = view(exe), starts = [], lists = [], events = [], i, o;
    for (i = 0; i < v.getUint32(TABLE) >> 2; i++) starts.push(TABLE + v.getUint32(TABLE + 4 * i));
    starts.forEach(function (start, n) {
      var end = exe.length, count = 0;
      starts.forEach(function (s) { if (s > start && s < end) end = s; });
      var first = events.length;
      for (o = start; o < end;) {
        var frame = v.getUint16(o), b = exe[o + 2], op = exe[o + 3], args = b >> 6;
        if (op > 0x50) break;
        events.push([frame, b & 15, D.ops[op], args, args > 0 ? exe[o + 4] : 0, args > 1 ? exe[o + 5] : 0, args > 2 ? exe[o + 6] : 0]);
        count++;
        o += 4 + args;
        if (op === 0x0c && (frame === 0xd2ef || v.getUint16(o) < frame)) break;
      }
      lists.push([D.listClips[n], count, first]);
    });
    var w = Writer();
    w.text("SSGD"); w.u16(2, D.clips.length, lists.length, D.scenes);
    D.clips.forEach(function (c) { w.u32(c[0], c[1]); });
    lists.forEach(function (l) { w.u16(l[0], l[1]); w.u32(l[2]); });
    events.forEach(function (e) { w.u16(e[0]); w.bytes(e.slice(1)); });
    for (i = 0; i < D.scenes; i++) {
      var name = new Uint8Array(38), at = v.getUint32(SCENES + 8 * i);
      for (o = 0; o < 37 && exe[at + o]; o++) name[o] = exe[at + o];
      w.u16(v.getUint32(SCENES + 8 * i + 4)); w.bytes(name);
    }
    return w.done();
  }

  // ---- HUD.DAT: the cockpit, dashboard and crosshair, and what the chrome mirrors -----------------------------------------
  function hud(sets, mirror) {
    var LAYOUT = [[2, 1], [3, 12], [4, 11], [5, 4], [6, 12], [1, 1]];
    var PIECES = [[0, 0, 320, 31], [0, 31, 56, 141], [264, 31, 56, 141], [0, 172, 320, 68]];
    var images = [], i, x, y;
    function saturn(c, scale) {                 // rows of whole 8 pixels, the Saturn's colours
      var w8 = (c.w + 7) & ~7, px = new Uint16Array(w8 * c.h);
      for (var yy = 0; yy < c.h; yy++) for (var xx = 0; xx < c.w; xx++) {
        var k = yy * c.w + xx, v = c.px[k];
        if (c.on[k] && v) px[yy * w8 + xx] = 0x8000 | Math.min((v & 31) * scale, 31) << 10 | Math.min((v >> 5 & 31) * scale, 31) << 5 |
          Math.min((v >> 10) * scale, 31);
      }
      return { w: w8, h: c.h, px: px, x: 0, y: 0 };
    }
    var cockpit = cel(sets[0], 0), shade = cel(sets[14], 0);
    [1, 4].forEach(function (scale) {
      var whole = saturn(cockpit, scale);
      PIECES.forEach(function (p) {
        var px = new Uint16Array(p[2] * p[3]);
        for (y = 0; y < p[3]; y++) px.set(whole.px.subarray((p[1] + y) * 320 + p[0], (p[1] + y) * 320 + p[0] + p[2]), y * p[2]);
        images.push({ w: p[2], h: p[3], px: px, x: p[0], y: p[1] });
      });
    });
    LAYOUT.forEach(function (l) { for (i = 0; i < l[1]; i++) images.push(saturn(cel(sets[l[0]], i), 1)); });

    // the chrome: the cockpit's pixels with the P bit; the patch's own data says which spot of the video each one shows
    var refl = Writer(), base = 0, last = 0, used = 0, entries = mirror.length >> 1;
    PIECES.forEach(function (p) {
      for (y = 0; y < p[3]; y++) for (x = 0; x < p[2]; x++) {
        var k = (p[1] + y) * 320 + p[0] + x;
        if (!cockpit.on[k] || !cockpit.p[k]) continue;
        var seen = mirror[2 * used] << 8 | mirror[2 * used + 1];
        used++;
        if (seen === 0xffff) continue;          // (nothing behind it)
        var v = cockpit.px[k], dim = shade.on[k] ? ((shade.px[k] >> 10) >> 2) + 1 : 8, place = base + y * p[2] + x;
        refl.u32((v >> 10 | (v & 31) << 10 | (v >> 5 & 31) << 21 | (dim - 1) << 28) >>> 0);
        refl.u16(seen, place - last);
        last = place;
      }
      base += (p[2] * p[3] + 15) & ~15;
    });
    if (used !== entries) throw new Error("The cockpit's picture isn't the expected one: the disc image may be damaged.");

    var w = Writer(), at = 8 + 12 * images.length + 8;
    w.text("SSHD"); w.u16(3, images.length);
    images.forEach(function (m) { w.u16(m.w, m.h, m.x, m.y); w.u32(at); at += m.px.length * 2; });
    w.u32(at, refl.size() / 8);
    images.forEach(function (m) { w.words(m.px); });
    w.bytes(refl.done());
    return w.done();
  }

  // ---- SPRITES.DAT: bats, zerks, the thing that points the way, shots, the PAUSED sign -----------------------------------
  function sprites(sets) {
    function picture(s, n, dim) {
      var c = cel(s, n), px = new Uint16Array(c.w * c.h);
      for (var i = 0; i < px.length; i++) {
        var v = c.px[i], r = v >> 10, g = v >> 5 & 31, b = v & 31;
        if (!c.on[i] || !v) continue;
        if (dim && !c.p[i]) { r = r * 7 >> 3; g = g * 7 >> 3; b = b * 7 >> 3; }
        v = b << 10 | g << 5 | r;
        px[i] = !dim ? v : c.p[i] ? v | 0x8000 : Math.max(v, 1);
      }
      return { w: c.w, h: c.h, px: px };
    }
    function bats(s) {
      var pal = {}, table = new Uint16Array(256), count = 0, w = Writer();
      var frames = s.frames.map(function (_, n) {
        var px = picture(s, n, false).px;
        Array.from(new Set(px)).sort(function (a, b) { return a - b; }).forEach(function (c) {
          if (c && !pal[c]) { pal[c] = ++count; table[count] = c; }
        });
        return Uint8Array.from(px, function (c) { return c ? pal[c] : 0; });
      });
      w.u16(frames.length, 0); w.words(table); frames.forEach(function (f) { w.bytes(f); });
      return w.done();
    }
    function lists(s, dim) {
      var n = s.frames.length, head = 4 + 4 * (n + 1), w = Writer(), body = Writer(), offsets = [head];
      for (var i = 0; i < n; i++) {
        var px = picture(s, i, dim).px, out = [];
        for (var k = 0; k < px.length; k++) if (px[k]) out.push(k, px[k]);
        body.words(out);
        offsets.push(head + body.size());
      }
      w.u16(n, 0); offsets.forEach(function (o) { w.u32(o); }); w.bytes(body.done());
      return w.done();
    }
    function shots(from) {
      var pics = [], w = Writer(), body = Writer();
      from.forEach(function (s) { for (var i = 0; i < 4; i++) pics.push(picture(s, i, true)); });
      var head = 4 + 8 * pics.length;
      w.u16(pics.length, 0);
      pics.forEach(function (p) {
        var mx = 0, my = 0, i;
        for (i = 0; i < p.px.length; i++) if (p.px[i]) { mx = Math.max(mx, i % p.w); my = Math.max(my, Math.floor(i / p.w)); }
        w.u16(mx + 1, my + 1); w.u32(head + body.size());
        for (i = 0; i <= my; i++) body.words(p.px.subarray(i * p.w, i * p.w + mx + 1));
        if (body.size() % 4) body.u16(0);
      });
      w.bytes(body.done());
      return w.done();
    }
    function sign(s) {
      var p = picture(s, 0, false), w = Writer();
      w.u16(256, 75, 35, 82);
      for (var y = 0; y < 75; y++) { w.words(p.px.subarray(y * 250, y * 250 + 250)); w.words(new Uint16Array(6)); }
      return w.done();
    }
    var parts = [bats(sets[7]), lists(sets[9], true), lists(sets[10], false), shots([sets[8], sets[12]]), sign(sets[11])];
    var out = Writer(), at = 8 + 4 * parts.length;
    out.text("SSSP"); out.u16(3, 0);
    parts.forEach(function (p) { out.u32(at); at += p.length; });
    parts.forEach(function (p) { out.bytes(p); });
    return out.done();
  }

  // ---- SFX.DAT: the sound effects -----------------------------------------------------------------------------------------
  async function sounds(D, exe, read) {
    var v = view(exe), w = Writer(), body = Writer(), head = 8 + 13 * 12, snd = {};
    D.sounds.forEach(function (s) { snd[s[0]] = { block: v.getUint32(s[1]), size: v.getUint32(s[1] + 4), tl: s[2] }; });
    w.text("SSFX"); w.u16(1, 13);
    for (var n = 0; n < 13; n++) {
      var s = snd[n];
      if (!s) { w.u32(0, 0, 0); continue; }
      w.u32(head + body.size(), s.size); w.u8(s.tl, 0, 0, 0);
      body.bytes(await read(s.block * 2048, s.size));
      if (s.size & 1) body.u8(0);
    }
    w.bytes(body.done());
    return w.done();
  }

  // D = the patch data, own = its unpacked part, file(path, length, from) reads from the player's disc
  async function convert(D, own, file) {
    var exe = await file("/launchme"), sets = celSets(await file("/discdata.bin", CELS));
    var g = D.game;
    return {
      "GAME.DAT": game(g, exe),
      "HUD.DAT": hud(sets, own.subarray(g.mirror[0], g.mirror[0] + g.mirror[1])),
      "SPRITES.DAT": sprites(sets),
      "SFX.DAT": await sounds(g, exe, function (from, length) { return file("/discdata.bin", length, from); })
    };
  }

  if (typeof module !== "undefined") module.exports = convert;
  else (root.CONVERT = root.CONVERT || {}).sewershark = convert;
})(this);
