// Test a game's patch under Node 22 or later, against our own build of its Saturn disc:
//     node tools/test.js ID OUR.iso DISC_IMAGE [DISC_IMAGE ...]         (each a .chd, .bin or .iso of the original)
//     node tools/test.js ID OUR_FOLDER DISC_1 DISC_2                (a game on several discs: our finished files are in the folder)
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

async function several() {                      // a game on several discs
  var given = [], t = Date.now(), all = Object.keys(D.discs);
  for (var i = 0; i < images.length; i++) given.push({ name: path.basename(images[i]), blob: await fs.openAsBlob(images[i]) });
  async function find(files) { return P.identifyDiscs(D, G, files); }
  async function wrong(what, files, words) {
    try { var r = await find(files), m = r.problems.map(function (e) { return e.message; }).join(" "); check(words.test(m), what + ": " + m); }
    catch (e) { check(words.test(e.message), what + ": " + e.message); }
  }
  var r = await find(given.slice().reverse());
  check(all.every(function (n, i) { return r.found[n] && r.found[n].disc.name === given[i].name; }) && !r.problems.length, "both discs found, in any order");
  var alone = await find([given[1]]);
  check(Object.keys(alone.found).join() === all[1], "disc " + all[1] + " on its own");
  var last = 0, made = await P.build(D, convert, r.found, function (p) { if (p < last) check(false, "progress went back"); last = p; });
  check(last === 1, "progress reached the end");
  for (i = 0; i < made.files.length; i++) check(await same(made.files[i].blob, path.join(ours, made.files[i].name)), made.files[i].name + ": the same as ours");
  console.log("      " + ((Date.now() - t) / 1000).toFixed(1) + " s, " + Math.round(process.memoryUsage().rss / 1e6) + " MB of memory");
  if (process.env.ZIP) {
    fs.writeFileSync(process.env.ZIP, "");
    for await (var part of P.pack(D, made, G.readme.replace(/\{name\}/g, D.name)).stream()) fs.appendFileSync(process.env.ZIP, part);
  }
  await wrong("a cue on its own", [{ name: "x.cue", blob: new Blob(["FILE"]) }], /only the \.cue/);
  await wrong("an archive", [{ name: "x.zip", blob: new Blob(["PK"]) }], /archive/);
  await wrong("our own Saturn disc", [{ name: "s.bin", blob: await fs.openAsBlob(path.join(ours, D.files[0].name)) }], /isn't a 3DO disc/);
  await wrong("an image cut short", [{ name: "cut.bin", blob: given[0].blob.slice(0, Math.floor(given[0].blob.size * 0.6)) }], /cut short/);
  if (!/chd$/i.test(given[1].name)) {
    var mid = Math.floor(given[1].blob.size / 2 / 2352) * 2352;
    r.found[all[1]] = (await find([{ name: "bad.bin", blob: new Blob([given[1].blob.slice(0, mid + 700), new Uint8Array([1, 2, 3, 4]), given[1].blob.slice(mid + 704)]) }])).found[all[1]];
    try { await P.build(D, convert, r.found, function () {}); check(false, "wrong bytes on disc 2: not refused"); }
    catch (e) { check(/disc 2 image is damaged/.test(e.message), "wrong bytes on disc 2: " + e.message); }
  }
}

(async function () {
  if (D.discs) { await several(); console.log(failures ? failures + " failed" : "all passed"); process.exit(failures ? 1 : 0); }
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
