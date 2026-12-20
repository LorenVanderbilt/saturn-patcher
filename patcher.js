// The patcher's engine, shared by every game: opening the player's disc image (CHD, BIN/CUE or ISO), finding files on
// a 3DO disc, and putting the Saturn disc together as a zip. index.html drives it; tools/test.js runs it under Node.
// A disc is far too big for memory, so everything here goes piece by piece and the download is a Blob, whose pieces the
// browser can keep on disk. What a game does with its files is games/<id>/convert.js; its data is games/<id>/patchdata.js.
(function (root) {
  "use strict";
  var CHD = typeof module !== "undefined" ? require("./chd.js") : root.CHD;
  var PIECE = 2048;                             // sectors read at a time (4 MB)

  // CRC-32, 8 bytes at a step
  var T = (function () {
    var t = [], n, k, c;
    for (k = 0; k < 8; k++) t.push(new Int32Array(256));
    for (n = 0; n < 256; n++) {
      for (c = n, k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[0][n] = c;
    }
    for (n = 0; n < 256; n++) for (k = 1; k < 8; k++) t[k][n] = (t[k - 1][n] >>> 8) ^ t[0][t[k - 1][n] & 255];
    return t;
  })();
  // crc(data) -> number; crc(more, before) goes on from what came before
  function crc(d, before) {
    var c = ~(before || 0), i = 0, n = d.length - 7;
    var a = T[7], b = T[6], e = T[5], f = T[4], g = T[3], h = T[2], j = T[1], k = T[0];
    for (; i < n; i += 8) {
      c ^= d[i] | d[i + 1] << 8 | d[i + 2] << 16 | d[i + 3] << 24;
      c = a[c & 255] ^ b[c >>> 8 & 255] ^ e[c >>> 16 & 255] ^ f[c >>> 24] ^ g[d[i + 4]] ^ h[d[i + 5]] ^ j[d[i + 6]] ^ k[d[i + 7]];
    }
    for (; i < d.length; i++) c = (c >>> 8) ^ k[(c ^ d[i]) & 255];
    return ~c >>> 0;
  }

  function fromBase64(text) {
    var bin = atob(text), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function bytes(blob, from, length) {
    return new Uint8Array(await blob.slice(from, from + length).arrayBuffer());
  }

  // ---- the player's disc image ----------------------------------------------------------------------------------------
  // given: [{name, blob}]. Returns {name, kind, sectors, read(first, count)} with read() giving 2,048-byte sectors, and for an
  // ISO also blob (its sectors as they are). Throws an Error with words for the player if it can't.
  async function openDisc(given) {
    function ext(f) { return (/\.([^.]+)$/.exec(f.name.toLowerCase()) || [])[1] || ""; }
    var files = given.filter(function (f) { return f.name.split("/").pop()[0] !== "."; });
    var packed = files.filter(function (f) { return /^(zip|7z|rar|gz)$/.test(ext(f)); })[0];
    var chd = files.filter(function (f) { return ext(f) === "chd"; })[0];
    var big = files.filter(function (f) { return !/^(zip|7z|rar|gz|chd|cue|txt)$/.test(ext(f)); })
      .sort(function (a, b) { return b.blob.size - a.blob.size; })[0];
    if (!chd && !big) {
      if (packed) throw new Error(packed.name + " is an archive. Unpack it first, then drop in the disc image that's inside (.chd, .bin or .iso).");
      if (files.some(function (f) { return ext(f) === "cue"; }))
        throw new Error("That's only the .cue file, a small list. The game is in the .bin file next to it: drop that in (or both).");
      throw new Error("There's no disc image in there. Drop in a .chd, .bin or .iso file.");
    }
    var file = chd || big, magic = file.blob.size > 16 ? await bytes(file.blob, 0, 16) : new Uint8Array(16);
    if (String.fromCharCode.apply(null, magic.subarray(0, 8)) === "MComprHD") {
      var image = await CHD.open(file.blob);
      return { name: file.name, kind: "CHD", sectors: image.frames,
               read: async function (first, count) { return cook(await image.read(first, count)); } };
    }
    if (magic[0] === 0 && magic[1] === 255 && magic[10] === 255 && magic[11] === 0)
      return { name: file.name, kind: "BIN", sectors: Math.floor(file.blob.size / 2352), read: async function (first, count) {
        var raw = await bytes(file.blob, first * 2352, count * 2352);
        if (raw.length !== count * 2352) throw new Error("The disc image ends early: " + file.name + " looks cut short.");
        return cook(raw);
      } };
    return { name: file.name, kind: "ISO", sectors: Math.floor(file.blob.size / 2048), blob: file.blob, read: async function (first, count) {
      var d = await bytes(file.blob, first * 2048, count * 2048);
      if (d.length !== count * 2048) throw new Error("The disc image ends early: " + file.name + " looks cut short.");
      return d;
    } };
  }
  function cook(raw) {                          // raw sectors (2,352 bytes) -> their 2,048 bytes of data
    var n = raw.length / 2352, out = new Uint8Array(n * 2048);
    for (var i = 0; i < n; i++) {
      var at = i * 2352 + (raw[i * 2352 + 15] === 2 ? 24 : 16);
      out.set(raw.subarray(at, at + 2048), i * 2048);
    }
    return out;
  }

  // The files of a 3DO disc (its Opera file system): {path in lower case: {first (sector), size}}, or null if it isn't one.
  async function operaFiles(disc) {
    var v = await disc.read(0, 1), d = new DataView(v.buffer), out = {}, seen = 0;
    if (v[0] !== 1 || v[1] !== 0x5A || v[2] !== 0x5A || v[6] !== 1) return null;
    async function walk(first, blocks, path) {
      for (var i = 0; i < blocks; i++) {
        if (++seen > 2000) throw new Error("This disc's list of files is damaged.");
        var b = await disc.read(first + i, 1), dv = new DataView(b.buffer), end = Math.min(dv.getUint32(12), 2048), o = dv.getUint32(16);
        while (o < end && o + 72 <= 2048) {
          var flags = dv.getUint32(o), name = "", c;
          for (var k = 0; k < 32 && (c = b[o + 32 + k]); k++) name += String.fromCharCode(c);
          var at = dv.getUint32(o + 68), full = path + "/" + name.toLowerCase();
          if ((flags & 255) === 7) await walk(at, dv.getUint32(o + 20), full);
          else out[full] = { first: at, size: dv.getUint32(o + 16) };
          o += 68 + 4 * (dv.getUint32(o + 64) + 1);
          if (flags & 0xC0000000) break;
        }
      }
    }
    await walk(d.getUint32(100), d.getUint32(88), "");
    return out;
  }

  // Part of a file, in memory (small parts only): length bytes (default all) from byte "from" (default 0)
  async function readFile(disc, f, length, from) {
    var at = from || 0, n = Math.min(f.size - at, length || f.size), first = Math.floor(at / 2048), skip = at % 2048;
    return (await disc.read(f.first + first, Math.ceil((skip + n) / 2048))).slice(skip, skip + n);
  }

  // ---- checking and building ------------------------------------------------------------------------------------------
  // given -> {disc, files} if it is D's game, else an Error saying what is wrong.
  async function identify(D, G, given) {
    var disc = await openDisc(given), files = await operaFiles(disc);
    if (!files) throw new Error(disc.name + " isn't a 3DO disc. This patch needs " + G.needs + ".");
    await checkSource(D.source, G, disc, files);
    return { disc: disc, files: files };
  }
  async function checkSource(source, G, disc, files) {
    for (var i = 0; i < source.length; i++) {
      var s = source[i], f = files[s.path];
      if (!f) throw new Error("This is a 3DO disc, but not " + G.game + ". This patch needs " + G.needs + ".");
      if (f.size !== s.size || crc(await readFile(disc, f, s.check)) !== s.crc)
        throw new Error("This is a different version of " + G.game + ", or a damaged copy (" + s.path.slice(1) + " doesn't match). " +
          "This patch needs " + G.needs + ".");
      if (f.first + Math.ceil(f.size / 2048) > disc.sectors) throw new Error(disc.name + " is cut short: the end of the disc is missing.");
    }
  }

  // For a game on several discs (D.discs = {1: {source}, 2: ...}), given in any order, together or not:
  // {found: {1: {disc, files}...}, problems: [what is wrong with each other file]}.
  async function identifyDiscs(D, G, given) {
    var found = {}, problems = [], images = given.filter(function (f) {
      return f.name.split("/").pop()[0] !== "." && !/\.(zip|7z|rar|gz|cue|txt)$/i.test(f.name);
    });
    if (!images.length) await openDisc(given);                          // (throws, with the reason)
    for (var i = 0; i < images.length; i++) {
      try {
        var disc = await openDisc([images[i]]), files = await operaFiles(disc), mine = null;
        if (!files) throw new Error(disc.name + " isn't a 3DO disc. This patch needs " + G.needs + ".");
        Object.keys(D.discs).forEach(function (n) { if (files[D.discs[n].data]) mine = n; });
        if (!mine) throw new Error(disc.name + " is a 3DO disc, but not " + G.game + ". This patch needs " + G.needs + ".");
        await checkSource(D.discs[mine].source, G, disc, files);
        found[mine] = { disc: disc, files: files };
      } catch (e) { problems.push(e); }
    }
    return { found: found, problems: problems };
  }

  // Builds the files of a game on several discs: {files: [{name, blob, crc}]}. convert() gives the first track's own files and hands over the
  // second track (the video) piece by piece.
  async function buildFiles(D, convert, src, progress) {
    var own = ownData(D), parts = [], sum = 0;
    var made = await convert(D, src, { crc: crc, readFile: readFile, out: function (d) { parts.push(new Blob([d])); sum = crc(d, sum); } }, progress);
    checkMade(D, made);
    var first = [];
    D.layout.forEach(function (l) {
      if (l[0] === "data") return first.push(own.subarray(l[1], l[1] + l[2]));
      var whole = new Uint8Array(Math.ceil(made[l[1]].length / 2048) * 2048);
      whole.set(made[l[1]]); first.push(whole);
    });
    var one = new Blob(first), video = new Blob(parts), out = [
      { name: D.files[0].name, blob: one, crc: crc(new Uint8Array(await one.arrayBuffer())) }, { name: D.files[1].name, blob: video, crc: sum }];
    out.forEach(function (f, i) {
      if (f.blob.size !== D.files[i].size || f.crc !== D.files[i].crc) throw new Error("The finished disc came out wrong (" + f.name + "). Please report this.");
    });
    return { files: out };
  }

  function ownData(D) {
    var own = new Uint8Array(D.blobSize);
    if (CHD.inflate(fromBase64(D.blob), own) !== D.blobSize || crc(own) !== D.blobCrc)
      throw new Error("The patch data didn't load whole. Reload the page and try again.");
    return own;
  }
  function checkMade(D, made) {
    Object.keys(D.made).forEach(function (n) {
      if (made[n].length !== D.made[n].size || crc(made[n]) !== D.made[n].crc)
        throw new Error(n + " came out wrong: the disc image is damaged, or there's a fault in the patcher. Please report this.");
    });
  }

  // Builds the Saturn disc from identify()'s result: a Blob, with its CRC. D.layout lists the image's pieces in order:
  // ["data", from, length] in the patch's own data, ["made", name] a file convert() made (padded to whole sectors), ["disc", path] a file copied
  // as it is. progress(0..1) is called on the way.
  async function build(D, convert, src, progress) {
    if (D.discs) return buildFiles(D, convert, src, progress);
    var own = ownData(D), parts = [], sum = 0, total = 0, size = 0;
    var made = await convert(D, own, function (path, length, from) { return readFile(src.disc, src.files[path], length, from); });
    checkMade(D, made);
    function add(d) { parts.push(new Blob([d])); sum = crc(d, sum); size += d.length; }
    for (var i = 0; i < D.layout.length; i++) {
      var l = D.layout[i];
      if (l[0] === "data") add(own.subarray(l[1], l[1] + l[2]));
      else if (l[0] === "made") {
        var m = made[l[1]], whole = new Uint8Array(Math.ceil(m.length / 2048) * 2048);
        whole.set(m); add(whole);
      } else {
        var f = src.files[l[1]], n = Math.ceil(f.size / 2048), check = 0;
        for (var at = 0; at < n; at += PIECE) {
          var count = Math.min(PIECE, n - at), d = await src.disc.read(f.first + at, count);
          if (f.size % 2048 && at + count === n) d.fill(0, d.length - 2048 + f.size % 2048);
          check = crc(d, check);
          if (src.disc.blob) { sum = crc(d, sum); size += d.length; } else add(d);
          total += count;
          progress(Math.min(1, total / n));
          await new Promise(function (go) { setTimeout(go, 0); });      // (lets the page draw its progress)
        }
        if (src.disc.blob) parts.push(src.disc.blob.slice(f.first * 2048, (f.first + n) * 2048));
        if (check !== l[2]) throw new Error("Part of this disc image is damaged (" + l[1].slice(1) + " doesn't match the original disc). " +
          "Try another copy, or dump your disc again.");
      }
    }
    if (size !== D.iso.size || sum !== D.iso.crc) throw new Error("The finished disc came out wrong. Please report this.");
    return { blob: new Blob(parts), crc: sum };
  }

  // A zip of [{name, data} or {name, blob, crc}], nothing compressed (the video wouldn't get smaller), as a Blob.
  function zip(files) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0, now = new Date();
    var time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    files.forEach(function (f) {
      var name = enc.encode(f.name), size = f.blob ? f.blob.size : f.data.length, c = f.blob ? f.crc : crc(f.data);
      var head = new Uint8Array(30 + name.length), h = new DataView(head.buffer);
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, c, true);
      h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true); head.set(name, 30);
      var dir = new Uint8Array(46 + name.length), d = new DataView(dir.buffer);
      d.setUint32(0, 0x02014b50, true); d.setUint16(4, 0x0314, true); d.setUint16(6, 20, true); d.setUint16(8, 0x0800, true);
      d.setUint16(12, time, true); d.setUint16(14, date, true); d.setUint32(16, c, true); d.setUint32(20, size, true);
      d.setUint32(24, size, true); d.setUint16(28, name.length, true); d.setUint32(38, 0o100644 * 65536, true);
      d.setUint32(42, offset, true); dir.set(name, 46);
      parts.push(head, f.blob || f.data);
      central.push(dir);
      offset += head.length + size;
    });
    var dirSize = central.reduce(function (n, c) { return n + c.length; }, 0);
    var tail = new Uint8Array(22), t = new DataView(tail.buffer);
    t.setUint32(0, 0x06054b50, true); t.setUint16(8, files.length, true); t.setUint16(10, files.length, true);
    t.setUint32(12, dirSize, true); t.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [tail]), { type: "application/zip" });
  }

  // The download: a folder named after the port and its version (D.name), with the disc image, its .cue and a README.
  function pack(D, iso, readme) {
    var enc = new TextEncoder(), base = D.name + "/";
    readme = enc.encode(readme.replace(/\n/g, "\r\n"));
    if (iso.files) return zip(iso.files.map(function (f) { return { name: base + f.name, blob: f.blob, crc: f.crc }; })
      .concat([{ name: base + D.cueName, data: enc.encode(D.cue) }, { name: base + "README.txt", data: readme }]));
    return zip([{ name: base + D.name + ".iso", blob: iso.blob, crc: iso.crc },
                { name: base + D.name + ".cue", data: enc.encode(D.cue) },
                { name: base + "README.txt", data: readme }]);
  }

  var api = { crc: crc, openDisc: openDisc, operaFiles: operaFiles, identify: identify, identifyDiscs: identifyDiscs, build: build, pack: pack, zip: zip };
  if (typeof module !== "undefined") module.exports = api;
  else root.Patcher = api;
})(this);
