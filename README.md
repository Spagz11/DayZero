# DayZero

A Soviet-flavoured post-apocalyptic survival **simulation** set in the fictional **Kostrova Oblast**.
You don't play a survivor: you watch AI survivors try to live, loot, trust, betray and die
in a persistent world.

**Play:** https://spagz11.github.io/DayZero/ (open on your phone, then *Add to Home Screen*).

## Controls
- **Drag** to pan, **pinch** (or mouse wheel) to zoom.
- **Twist two fingers** to rotate, **drag two fingers up/down** to tilt (mouse: right-drag or shift-drag).
- **Compass** (bottom-left): tap for north-up, double-tap for a straight-down view.
- **Tap a survivor** to follow them and see their condition, thoughts, inventory, relationships and memories.
- **Survivors** lists everyone; **Log** is the admin log of every conversation, event, loot find and death.
- **1× / 2× / 4× / 8×** changes simulation speed.
- **Admin console (hidden):** long-press the clock (or press `` ` `` on a keyboard). Loot zone overlay,
  loot tier gradient, zone painting, loot table editor, loot amount and respawn controls.

## Version 4 (Stage 3: the infected and combat)
- **The infected:** ~150 runners spread through towns, the industrial zone, the military base and farms.
  They notice survivors by sight and sound, sprint after them, lose them when line of sight breaks,
  come running to gunshots, and respawn over time. Population adjustable in the admin console.
- **Fighting:** survivors fight the infected with melee weapons or guns, or run. Guns use real ammo
  (9mm, 12ga, 7.62), make noise heard hundreds of metres away, and miss more at range, at night and
  when shooting at moving targets. Tracers, muzzle flashes and blood.
- **Injuries:** bleeding (bandages and rags), infection from bites (antibiotics), death by blood loss.
- **Firefights:** bandits shoot armed targets, robbers may fire on fleeing victims, standoffs can erupt,
  revenge-seekers shoot on sight, frightened people panic-fire, groups return fire to cover each other.
  Killers are remembered (and hunted) by their victims and the victims' friends.
- **Reactions to gunfire:** distant shots scare cautious survivors away and draw vultures in.
- **Fixes:** no more back-and-forth shuffling, survivors finish the loot trip they started, easier tapping.

## Version 3 (Phase 2: the brain)
- **Aims and plans:** every survivor picks a long-term aim from personality, gear and history
  (gear up, raid the military base, banditry, keep watch from high ground, revenge, find company, live off
  the forest, hold out somewhere safe, help others) and works through its steps. Shown in their panel.
- **Terrain tactics:** the world is analysed for overwatch spots (high ground, cover, clear view) and
  ambush buildings overlooking water pumps, wells and fuel stations. Watchers and bandits use them.
- **Hold-ups:** armed survivors can rob people at gunpoint. Victims comply, run, or stand their ground
  (if armed or with their group), remember who did it, and may want revenge.
- **Groups:** survivors can team up after a good conversation, follow a leader, warn each other,
  share food and water, split up, and sometimes betray a sleeping companion.
- **Emotions:** fear and morale rise and fall with what happens to them and change their decisions.
- **Map:** denser industrial/military/farm compounds with props, meandering rivers and roads,
  a railway with a station and freight wagons, abandoned cars. Tap a survivor (or their name) to select them.

## Version 2 (3D)
- Real-time 3D (three.js): a baked aerial ground texture (muted strip fields, meadows, dark forest canopy,
  gardens, yards), real hills, textured buildings (plaster, timber, concrete panel blocks, corrugated metal;
  tiled, corrugated and flat roofs), churches with domes, silos, watchtowers, fences, 3D trees.
- A sun that moves across the sky (east → south → west) with real shadows; low golden light at dawn/dusk,
  moonlight with phases at night, flashlight spotlights, fog, rain and lightning.
- Organic towns grown along winding streets, collective-farm compounds, industrial and military compounds,
  field patchwork and dirt tracks.
- Canopy cut-away around the survivor you follow.

## Version 1 (Stage 1 prototype)
- ~4 × 4 km generated slice of Kostrova Oblast: coast, rivers, lakes, hills, cliffs, birch/pine/spruce/oak forests,
  fields, tree lines, roads, bridges, a town, villages, an industrial zone, a kolkhoz, a military base,
  hunting camps and stands, water pumps, wells and fuel stations.
- Day/night cycle (1.5 h day, 30 min night), moon phases, weather (clear, overcast, fog, rain, thunderstorms).
- 14 survivors with personalities, needs, perception (line of sight + hearing), memory, beliefs, conversations,
  trust, lies, gifts, shadowing, hiding, avoiding, death and respawn on the coast with memories intact.
- Zone-based loot with a coast → north-west quality gradient, editable from the admin console.
- World is saved on your device and catches up on up to 30 minutes you were away.

See [DESIGN.md](DESIGN.md) for the full plan.

## Development
```bash
npm install
npm run dev
```
