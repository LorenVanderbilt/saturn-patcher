// The games this patcher knows, with the words its page uses for each. Each game's patch data is games/<id>/patchdata.js,
// written by that game's tools/release.py; how it makes its files is games/<id>/convert.js; this file is edited by hand.
//   name      the port's name              game      the original game's name ("Your copy of ...")
//   needs     the disc it needs, as the messages say it
//   blurb     one line for the list of games
//   page      the game's itch.io page (left out until there is one)
//   credit    the footer's line
//   readme    the download's README.txt ({name} = the port's name and version)
//   systems   step 3's choices: id, label, note, steps
(function (root) {
  var SEWER = "Sewer Shark © 1992 Digital Pictures. This port is an unofficial fan project by Loren Vanderbilt III, not affiliated with or endorsed by the makers " +
              "of the game or by Sega.";
  var GAMES = [
    {
      id: "sewershark",
      name: "Sewer Shark",
      game: "Sewer Shark",
      needs: "Sewer Shark for the 3DO",
      blurb: "The 1992 full motion video shooter, brought to the Sega Saturn from the 3DO version.",
      page: "https://powerwindows.itch.io/sewer-shark-saturn",
      credit: SEWER,
      systems: [
        { id: "satiator", label: "Saturn with a Satiator", note: "Tested on a real Saturn", steps: [
          "Unzip the download.",
          "Copy the whole \"{name}\" folder to your SD card.",
          "Eject the card, put it in the Satiator and pick {name} in its menu."] },
        { id: "loader", label: "Saturn with another loader", note: "Fenrir, SAROO and others: not tested yet", steps: [
          "Unzip the download.",
          "Copy the whole \"{name}\" folder to where your loader keeps its games. If it asks for a file, pick \"{name}.cue\".",
          "Not every loader has been tried. If yours has trouble, please say which one and what happens."] },
        { id: "emulator", label: "Emulator", note: "Mednafen, YabaSanshiro and Saturn.emu tested", steps: [
          "Unzip the download and keep its files together.",
          "Open \"{name}.cue\" in your emulator.",
          "Most Saturn emulators also need a Saturn BIOS file. See your emulator's own guide for where it goes."] },
        { id: "cdr", label: "Burn a CD-R", note: "Tested on a real Saturn", steps: [
          "Unzip the download.",
          "Open \"{name}.cue\" in a program that burns disc images and burn it at a low speed.",
          "A Saturn doesn't play burned discs by itself. There are many ways to make it: look up how for your console."] }
      ],
      readme: [
        "{name} for the Sega Saturn",
        "",
        "Free, not for sale. If you paid for this, please ask for a refund.",
        "",
        "WHAT'S HERE",
        "  {name}.iso  the disc",
        "  {name}.cue  the small file that describes it: keep the two together",
        "",
        "SATURN WITH A SATIATOR (tested)",
        "  Copy the whole \"{name}\" folder to your SD card and pick it in the Satiator's menu.",
        "",
        "SATURN WITH ANOTHER LOADER (not tested yet)",
        "  Copy the whole folder to where your loader keeps its games. If it asks for a file, pick \"{name}.cue\".",
        "",
        "EMULATOR (tested in Mednafen, YabaSanshiro and Saturn.emu)",
        "  Open \"{name}.cue\". Most Saturn emulators also need a Saturn BIOS file.",
        "",
        "CD-R (tested on a real Saturn)",
        "  Burn \"{name}.cue\" at a low speed. A Saturn doesn't play burned discs by itself. There are many ways to make",
        "  it: look up how for your console.",
        "",
        "PLEASE DON'T SHARE THIS DISC",
        "  It holds the original game. Share the patcher instead: it makes this from anyone's own 3DO disc.",
        "",
        SEWER.replace("©", "(c)"),
        "",
        "Built with libyaul, (c) 2012-2023 Israel Jacquez (MIT licence), and code after James Laird-Wah's libsatiator (Mozilla Public",
        "License 2.0). The licences and that code's source:",
        "https://github.com/LorenVanderbilt/saturn-patcher/tree/main/games/sewershark/licenses",
        ""
      ].join("\n")
    }
  ];
  if (typeof module !== "undefined") module.exports = GAMES;
  else root.GAMES = GAMES;
})(this);
