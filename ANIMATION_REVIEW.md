# Native animation review

Studio offers all 29 effect identifiers in the integration's
[Hub2 catalogue](custom_components/gemstone_lights/const.py).
The [Gemstone Lights gallery](https://www.gemstonelights.com/animations/)
shows 27 of them. Accent and Spectrum use app settings and pattern examples
as references. The gallery illustrates a particular installation and set of
colours. It does not specify the firmware algorithms or a speed scale.

## Choosing a pattern

**Static** writes individual bulb colours. Use it for arbitrary selections,
symmetry and per-bulb levels. **Motionless** repeats a palette on a complete
native zone. It shares the firmware and four-zone limit with the other
native effects. **Accent** also stays still and leaves gaps.

The [screen renderer](custom_components/gemstone_lights/scene.js) generates
the preview locally. The same effect, zone order and clock feed Editing,
Full 3D and the standalone viewer. Each zone starts at its own first bulb.
Changing walls or turning the camera preserves the palette position.
Reverse reads the order from the other end. A uniform fade or pulse can
look identical in either direction. One repeated colour can hide motion
in a chase, gradient or colour change. Try contrasting colours first.

## Visual comparison

This table describes what to look for on screen. The last column identifies
where the simulation makes a choice the app example cannot settle.

| Effect | Screen behaviour | What to check on hardware |
| --- | --- | --- |
| Accent | Fixed runs of lit bulbs alternate with gaps | Actual default spacing and colour order |
| Around | One edge replaces the previous colour along the zone | Time for one pass as the zone gets longer |
| Chase | The exact palette shifts one bulb at a time, including repeated colours and dark slots | Step rate and initial offset |
| Eyeball | Repeated pale outlines with coloured centres and moving pupils | Eye size, blink and pupil movement on short runs |
| Fade | The entire zone blends through the palette together | Transition curve and cycle time |
| Fireworks | A point travels, splits into two spreading fronts and fades | Launch positions, simultaneous bursts and tails |
| Flicker | Abrupt, irregular dips affect the whole run | How much of the zone changes together |
| Flow | A repeating stream enters from one end and clears behind it | Fill, exit and restart timing |
| Ghost | A pale highlight crosses a coloured field | Highlight colour, width and persistence |
| Glitch | Short patches flash at changing positions | Density and patch length |
| Glitter | Each point fades in or out during a fraction of its cycle | Active fraction across the zone and fade direction |
| Gradient | Broad moving blends use the selected colours | Band width and wrap at the last colour |
| Gradient Wave | Moving blends rise and fall in brightness | Number and depth of swells |
| IsoFade | Spaced lights fade in unison, leaving gaps | On and off lengths |
| Marquee | Highlights follow one another, with the first slot leading the tail | Repeat period and gap on short palettes |
| Motionless | A fixed palette repeats in native order | First bulb and direction on the physical zone |
| Multi Pulse | The repeating stripe pulses in place | Whether every stripe peaks together |
| Pacman | An edge clears and refills a stripe on alternate passes | Direction and handoff between colours |
| Pulse | The whole zone breathes, taking one colour per beat | Beat length relative to Fade |
| Pyramid Chase | Moving bands have triangular peaks and a dim base | Width, contrast and firmware parameter version |
| Smooth | Blocks glide with softened boundaries and gaps | Block length and spacing |
| Spectrum | The chosen colours alternate between solid areas and blends | Solid-to-blend ratio and movement |
| Spotlight | A small pool of light shifts between positions | Spot width and dwell time |
| Stack | Pieces travel from one end and settle at the other | Piece count, fill point and reset |
| Starry | Scattered points brighten and fade more gradually than Glitter | Density and fade envelope |
| Stretch | Bands expand and contract as colours advance | Expansion limits and release |
| Sway | Fixed colours shimmer gently in place | Depth and rate of variation |
| Tremor | Small patches shiver in brightness, with zero intensity steady | Patch size and contrast at low intensity |
| Wave | A bright edge travels with a fading tail | Length and brightness at the back of the tail |

## Controls and limits

Every native pattern carries an ordered RGBW palette, direction, speed,
brightness and a background word. The firmware decides which fields it uses.
The editor hides speed for Accent and Motionless. The screen uses illustrative
spacing, default colours, density and timing where the controller supplies
its own defaults. These illustrative values stay on screen.

| App controls reviewed | Studio support |
| --- | --- |
| Fireworks count, rocket colour and travel | Editable under **Custom settings** and used by the preview |
| Tremor intensity | Editable under **Custom settings** and used by the preview |
| Accent and IsoFade on and off lengths | **Custom bulb spacing** sets the lit count and the gap in bulbs |
| Eyeball outer colour and size, iris size, pupil colour and size, spacing | Controller defaults only |
| Glitter fade direction and active percentage | **Custom active bulbs & fade** sets the percentage and reverses the fade independently of zone direction |
| Starry density | No confirmed parameter in the reviewed patterns |
| Pyramid Chase pyramid length and colour length | Both lengths are editable in bulbs. Base brightness uses a different parameter version and remains unavailable |
| Smooth colour length and spacing | Both lengths are editable in bulbs |
| Spectrum solid and gradient lengths | Controller defaults only |
| Wave length and tail brightness | Controller defaults only |

Studio sends optional version-zero fields only when custom settings are
enabled for the effect. The field names, order and numeric formats come from
native patterns. Studio limits lengths to 1–255 bulbs, allows zero for a gap
and limits percentages to 0–100. These are editor limits. The accepted ranges
and visual behaviour on each firmware version still need hardware checks.
Gradient Wave has no confirmed bulb-count setting in the patterns reviewed.

## Verification

- **Offline tests** exercise all 29 effect names through Studio's preview
  command with simulated controllers. They check native payloads, the static
  pixel path, direction, time and distinct screen samples. The same frame
  must match at saved speeds 0, 128 and 255.
  A browser test checks the same Chase frame across two differently ordered
  zones, front and rear elevations, Full 3D and standalone at the pixel level.
- **Timing evidence** from earlier trials suggests Marquee repeats can stay
  similar across zone lengths while an Around pass grows with bulb count.
  Fade and Pulse cycle times differed across controllers at the same speed.
  Screen previews use a fixed medium pace for each effect regardless of
  the selected speed. Use **Preview live** to judge the actual speed on
  each building. Studio sends the requested speed to each controller
  without trying to align their timing.
- **Hardware verification remains open.** Compare the same native zone and
  palette in the app and Studio. Start with three contrasting colours. Add a
  duplicate and a dark slot to check spacing. Check reverse, a second speed,
  and both short and long zones. After one settling cycle, time at least five
  repeats at the same bulb. Record firmware, effect, settings, zone length and
  repeat range. For irregular effects compare density, contrast and the
  distribution of pauses instead of expecting identical frames.
