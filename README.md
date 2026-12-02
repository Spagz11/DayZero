# DayZero

A Soviet-flavoured post-apocalyptic survival **simulation** set in the fictional **Kostrova Oblast**.
You don't play a survivor: you watch AI survivors try to live, loot, trust, betray and die
in a persistent world.

**Play:** https://spagz11.github.io/DayZero/ (open on your phone, then *Add to Home Screen*).

## Controls
- **Drag** to pan, **pinch** (or mouse wheel) to zoom.
- **Tap a survivor** to follow them and see their condition, thoughts, inventory, relationships and memories.
- **Survivors** lists everyone; **Log** is the admin log of every conversation, event, loot find and death.
- **1× / 2× / 4× / 8×** changes simulation speed.
- **Admin console (hidden):** long-press the clock (or press `` ` `` on a keyboard). Loot zone overlay,
  loot tier gradient, zone painting, loot table editor, loot amount and respawn controls.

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
