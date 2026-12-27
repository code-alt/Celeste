# Celeste
Chords the *algorithmic* way. Celeste writes progressions, voices them across as many MIDI devices as you want, and sequences bass, arps, melodies and drums on top so they can grow into a whole song.

Play it at https://code-alt.github.io/Celeste/

# How it works
- **Sections** go across, **tracks** go down. Each cell picks a pattern (A to D) or silence.
- **Everything follows the chords.** Change a chord and the bass, arp and melody move with it.
- **Ranges are hard limits.** A track never plays outside its lowest and highest note.
- **Notes last as long as you draw them.** Drag from an empty step, or pull a note's right edge. Bass and chords can follow a chord change while they ring.
- **Right-click a step** for conditions (1:4, first loop, fills and so on), chance, rolls, nudges and parameter locks.
- **Routing** connects inputs (energy, LFOs, random, step strength, a MIDI knob) to outputs (any built-in sound setting, velocity, gate or MIDI CC). A lock on a step always wins.
- **Energy** rises or falls across a section. It drives loudness, and anything you route it to.
- **New > Ambient drift** is the original Celest: pads that keep finding new chords until you stop them.
- **File > Export MIDI** sends the whole song to your DAW.

# Your own sounds
- Drop audio files anywhere on the page to add them as tracks, or set a track to **My sound files** to play them as an instrument or a drum kit.
- **Add live input** in the mixer brings in a mic, an interface, or another app through a virtual audio cable. Inputs start muted, because a mic near speakers can howl.
- Sound files stay in your browser and are saved inside project files. The mixer can be hidden in Settings.
- MIDI export contains notes and controllers, not audio.

# Timing
- Everything is lined up by when you hear it. Celeste allows for the delay your browser reports for your speakers or headphones, so its own sounds land with your hardware.
- Each MIDI device has its own **Timing** in the track panel, for synths and samplers that are slow to speak. It is remembered per device, for every project.
- Set **Heard** to **Through a live input** if a device's audio comes back into the mixer. That adds a delay, so Celeste cues the device earlier to make up for it.

# Saving
- Your project stays in this browser as you work. **File > Save project** puts it in a file, which is the copy to keep or move to another computer.
- Starting or opening another project asks first if yours has changes that aren't in a file. So does closing the page, though phones often skip that one.

# Offline
- Celeste is an installable web app. Open it once with a connection and it keeps working without one, including your project and sound files.
- To install it, use **Settings > Install as an app** in Chrome or Edge, or **Share > Add to Home Screen** on an iPhone or iPad.
- When a new version is ready it waits until you stop playing, then asks before reloading.

# Playing
It keeps time in the background, so you can leave the tab and play along.

| Key | Does |
| --- | --- |
| Space | Start or stop |
| 1 to 9 | Jump to a section at the next bar |
| Hold F | Fill |
| Right-click a cell | Switch it off |
| Right-click a step | Everything else a step can do |
| Click, drag a note | Remove it, move it |
| Shift or Alt while drawing | Accent or soft note |
| Ctrl + drag | Draw separate steps |
| Arrows, Enter, Shift + arrows | Move, add and stretch by keyboard |
| Ctrl + Z | Undo |

# Demo
Seven minutes of the original Celest: https://youtu.be/KAduKS02p-w
<br />
<sub>Uses loopMIDI and a few Kontakt instances to create a huge sound.<sub>

# Requirements
1. Use a browser that has Web MIDI (Chrome, Edge or Firefox)
2. Have MIDI devices (ideally synths or other sound generators) or MIDI loopbacks. There is a small built-in sound if you don't

# To install
Clone the repo

Run `npm i && npm run dev`

# To put it on a website
Every push to `main` tests it, builds it and publishes it to GitHub Pages. The steps are in `.github/workflows/pages.yml`.

For any other host, run `npm run build` and upload everything inside `build/`, to the top of the site or to any folder in it. The site has to use HTTPS, or offline use, MIDI and microphones stay off.

The offline copy is only made by a real build, not by `npm run dev`. To try it on your own computer, run `npm run build && npm run preview`.

`npm test` checks the music engine: ranges, timing, note lengths, conditions, locks, stuck notes and MIDI export.
