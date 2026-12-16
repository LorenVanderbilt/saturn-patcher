// Test a game's patch under Node 22 or later, against our own build of its Saturn disc:
//     node tools/test.js ID OUR.iso DISC_IMAGE [DISC_IMAGE ...]         (each a .chd, .bin or .iso of the original)
// For each image: it is recognised, and the patcher's ISO is ours byte for byte. Then the cases that must be refused.
"use strict";
var fs = require("fs"), path = require("path");
var P = require("../patcher.js"), GAMES = require("../games.js");
var id = process.argv[2], ours = process.argv[3], images = process.argv.slice(4), failures = 0;
if (!images.length) { console.error("usage: node tools/test.js ID OUR.iso DISC_IMAGE ..."); process.exit(2); }
var D = require("../games/" + id + "/patchdata.js"), convert = require("../games/" + id + "/convert.js");
var G = GAMES.filter(function (g) { return g.id === id; })[0];

function check(ok, what) { console.log((ok ? "ok    " : "FAIL  ") + what); if (!ok) failures++; }
async function same(blob, file) {
  var f = fs.openSync(file, "r"), step = 1 << 24, b = Buffer.alloc(step);
  try {
    if (fs.fstatSync(f).size !== blob.size) return false;
    for (var at = 0; at < blob.size; at += step) {
      var n = fs.readSync(f, b, 0, step, at);
      if (Buffer.compare(b.subarray(0, n), Buffer.from(await blob.slice(at, at + n).arrayBuffer()))) return false;
    }
    return true;
  } finally { fs.closeSync(f); }
}
async function refused(what, given, words) {
  try { var s = await P.identify(D, G, given); await P.build(D, convert, s, function () {}); check(false, what + ": not refused"); }
  catch (e) { check(words.test(e.message), what + ": " + e.message); }
}

(async function () {
  for (var i = 0; i < images.length; i++) {
    var name = path.basename(images[i]), blob = await fs.openAsBlob(images[i]), t = Date.now();
    var src = await P.identify(D, G, [{ name: name, blob: blob }]);
    var iso = await P.build(D, convert, src, function () {});
    check(await same(iso.blob, ours), name + " (" + src.disc.kind + "): the same ISO as ours, " + ((Date.now() - t) / 1000).toFixed(1) + " s");
    if (i === images.length - 1 && process.env.ZIP) {
      fs.writeFileSync(process.env.ZIP, "");
      for await (var part of P.pack(D, iso, G.readme.replace(/\{name\}/g, D.name)).stream()) fs.appendFileSync(process.env.ZIP, part);
    }
  }
  var last = await fs.openAsBlob(images[images.length - 1]), lastName = path.basename(images[images.length - 1]);
  await refused("a cue on its own", [{ name: "x.cue", blob: new Blob(["FILE"]) }], /only the \.cue/);
  await refused("an archive", [{ name: "x.zip", blob: new Blob(["PK"]) }], /archive/);
  await refused("a text file", [{ name: "x.txt", blob: new Blob(["hello"]) }], /no disc image/);
  await refused("our own Saturn disc", [{ name: "s.iso", blob: await fs.openAsBlob(ours) }], /isn't a 3DO disc/);
  await refused("a tiny file", [{ name: "s.bin", blob: new Blob(["hi"]) }], /./);
  await refused("an image cut short", [{ name: lastName, blob: last.slice(0, Math.floor(last.size * 0.6)) }], /cut short|ends early/);
  if (!/chd$/i.test(lastName)) {
    var mid = Math.floor(last.size / 2);
    await refused("an image with one wrong byte", [{ name: lastName, blob: new Blob([last.slice(0, mid + 700), new Uint8Array([1, 2, 3, 4]), last.slice(mid + 704)]) }], /damaged/);
  }
  console.log(failures ? failures + " failed" : "all passed");
  process.exit(failures ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
