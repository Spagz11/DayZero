# DayZero — Design Document

> A Soviet-flavoured post-apocalyptic survival **simulation**. You don't play a survivor — you are the
> admin, watching 60+ AI survivors try to live, loot, trust, betray and die in a vast, persistent world.

Status: **Design phase** — nothing here is final. Edit freely.

---

## 1. Vision

- **Genre:** survival simulation / emergent-story observer game ("DayZ-style survival × RimWorld-style storytelling").
- **Player role:** pure observer. No god powers, no arcade spawning. You watch, follow, inspect and read.
- **Core promise:** survivors behave like human players. Nothing is scripted. Every action comes from what
  a survivor **sees, hears, remembers, believes and needs**.
- **Mood:** bleak, quiet, tense. A collapsed post-Soviet countryside: grey skies, birch forests,
  crumbling kolkhozes, concrete apartment blocks, rust, rain and silence broken by distant gunshots.
- **Platform:** mobile-first browser game (works on desktop too), installable to the home screen,
  hosted free on GitHub Pages.
- **Persistence:** one continuous world. It never resets. When you're away, the world keeps going
  (fast-simulated when you return), and you get a "while you were gone…" summary.

---

## 2. The Region — Kostrova Oblast

**Kostrova Oblast** (Костровская область) is a fictional region on the far edge of the former Soviet
Union. Abandoned after the outbreak, cut off from the grid and forgotten by whatever is left of the government.

### 2.1 Scale
- ~**20 × 20 km** (≈400 km²). A survivor jogging edge to edge takes ~**60 real minutes**.
- Procedurally generated from a **seed**, guided by hand-written placement rules so it feels designed.
- Landmarks (cities, bases, ship, castle, radio tower) are art-directed: we decide roughly where they go,
  the generator builds the land around them.

### 2.2 Layout & loot gradient
```
 N
 ┌──────────────────────────────────────────┐
 │ ★★★ HIGH-VALUE ZONE        mountain      │
 │ military bases, NW airfield   radio tower│
 │ castle ruins                             │  ← inland: mid-value
 │          lakes      industrial city      │     towns, hospitals,
 │   hunting country         rivers         │     police stations
 │                                    apart.│
 │      villages · kolkhozes · fields  ░░░░░│ ← EAST COAST (spawn)
 │                                     ░░░░░│
 │ ░░░░░░░░ port city ░░░ container ship ░░░│ ← SOUTH COAST (spawn)
 └──────────────────────────────────────────┘
```
- **Spawns:** along the **south** and **east** coasts. Poor loot, many people, many zombies.
- **Inland:** better towns, hospitals, police stations, hunting gear.
- **North-west:** the best loot. Military bases, the main airfield, the most danger.
- This gradient pulls every survivor's life into a journey: coast → inland → north-west.

### 2.3 Terrain & nature
- Rolling Eastern European landscape: gentle hills, steep **cliffs**, open fields on varied slopes,
  tree lines along fields and roads.
- **One major mountain** (with the radio tower near its summit).
- **Rivers**, small **streams**, several **lakes**, marshy lowland.
- Forests: **birch, pine, spruce, oak**, mixed woods. Bushes, tall grass, reeds near water.
- Vegetation matters for gameplay: it blocks sight, hides movement and slows travel.

### 2.4 Settlements & landmarks
| Type | Notes |
|---|---|
| **Port city** (south coast) | Largest city. Docks, warehouses, apartment blocks, hospital, police. |
| **Industrial city** (inland/east) | Factories, rail yard, **Soviet apartment blocks** (khrushchyovki / panel blocks). |
| **Towns & villages** | Wooden houses, a church, shop, school, a **water pump** each (most). |
| **Kolkhozes** | Collective farms: barns, tractor sheds, grain silos. |
| **Military bases** | Mainly north-west. Barracks, tents, watchtowers, high-tier weapons. |
| **Airfields** | Main airfield in the NW, a small one elsewhere. Hangars, control tower. |
| **Hospitals** | In cities and large towns. Medical loot. |
| **Police stations** | In towns and cities. Pistols, shotguns, ammo, vests. |
| **Radio tower** | Mountain-top transmitter station & bunker. Our own landmark, a famous dangerous spot. |
| **Castle ruins** | Medieval ruins on a cliff/hilltop. Great overwatch, frequent fights. |
| **Container ship** | A cargo ship run aground on the coast. Containers full of random loot. |
| **Fuel stations** | Along major roads. **Pumps always work.** |
| **Hunting camps, stands & shacks** | Scattered across rural forests. Rifles, clothing, overwatch spots. |
| **Wells** | In the countryside. Drinkable water. |

### 2.5 Power
- **No grid. No powerlines work. Anywhere.**
- A building or base can be powered with a **generator + spark plug + fuel**.
- Powered buildings can run lights (and later, base features). A lit window at night is visible for a
  long way. That's both comfort and danger.

### 2.6 Natural hotspots
Fuel pumps, water pumps, wells, the radio tower, the castle, airfields and the ship are places
everyone needs or wants. **Ambushes and overwatch at these spots are never scripted.** They emerge
because smart survivors learn these places attract people.

### 2.7 Names (starting list, all fictional)
Port city **Severomorsk-Kostrovsky** ("Kostrovsk"), industrial city **Zavodsk**, towns and villages such as
**Belaya Rechka, Krasny Bor, Lipovka, Staroye Selo, Gorelovo, Dubki, Polyana, Ozyorsk, Tikhaya Gavan,
Zarechye, Sosnovka, Kamenka**. Mountain **Gora Kostyor**, the castle **Ruins of Volchiy Kamen**
("Wolf Stone"), the radio station **Signal-7**. Names can be changed at any time.

---

### 2.8 Loot zones
Loot is spawned by **zone**. Zones are painted over the map as areas (not just per building), so a
house inside the military zone can still hold military gear, and a barn on the edge of an industrial
area can hold tools.

| Zone | Map colour | Typical loot |
|---|---|---|
| **Residential** | warm yellow | canned food, drinks, clothing, kitchen knife, matches, bandages, backpacks |
| **Industrial** | orange | pipe wrench, duct tape, leather sewing kit, hammer, pliers, spark plug, fuel canister, work clothes |
| **Military** | red | military rifles, ammo, helmets, vests, MREs, military backpacks, compasses |
| **Medical** | white/cyan | bandages, morphine, antibiotics, disinfectant, saline, splints |
| **Police** | blue | pistols, shotguns, ammo, vests, handcuffs, radios, flashlights |
| **Rural / farm** | green | potatoes, seeds, hatchets, rope, burlap sacks, jerry cans, wellies |
| **Hunting** | brown | hunting rifles, ammo, knives, camo clothing, binoculars, hunting backpacks |
| **Coastal** | teal | fishing gear, rope, rain coats, canned fish, flares |

- Each zone also has a **tier** that follows the map gradient (coast poor → north-west rich), which
  scales item rarity and quantity.
- Zones blend at the edges: a building near the border of two zones can draw from both.
- **Loot zone overlay:** a toggleable map layer that paints each zone in its colour with
  **smooth colour gradients** where zones meet.

### 2.9 Admin panel (hidden)
A tucked-away panel (long-press the clock, or press the `` ` `` key on desktop) where you can:
- See and toggle the **loot zone overlay** and the **loot tier gradient**.
- **Paint zones** directly on the map with your finger.
- Edit **what spawns where**: per zone, the item list, spawn weights, and how much loot each building gets.
- Respawn / clear loot, and reset to defaults.
All changes are saved on your device. This panel is the only "god" tool, and it only changes loot rules.

## 3. Time & Weather

- **Day/night cycle: 2 real hours** = **1.5 h of day + 30 min of night**, with dawn and dusk transitions.
- **Moon phases** affect how dark nights are.
- **Weather:** clear, overcast, fog, drizzle, heavy rain, thunderstorms, wind, cold snaps; later snow.
- Weather affects everything: visibility, sound masking, temperature, wetness, survivor mood and plans.

---

## 4. The Survivors (AI) — the heart of the game

**Rule zero:** no system ever decides "these two must fight" or "these two must be friends."
Every decision is made **by the survivor**, from **their own perception and beliefs**.

### 4.1 Population
- **60+ survivors** alive at once.
- Each has a **name** (Slavic names fitting the region), **personality**, **backstory snippet**, **memory**, and **relationships**.

### 4.2 Perception: they only know what they sense
- **Sight:** vision cone + true line of sight. Blocked by terrain, buildings, trunks and dense foliage.
  Detection depends on distance, light, weather, the target's stance, movement and cover.
  At night: hugely reduced, except for moonlight, fires and **flashlights** (which also reveal the user).
- **Hearing:** every sound has a loudness and propagates. Gunshots (kilometres), vehicles, footsteps
  (surface-dependent), doors, voices, zombies. Rain and wind mask sounds. Direction is approximate.
- **Clues:** opened doors, looted containers, bodies, footprints/tracks, smoke, campfires, lit windows, parked vehicles.

### 4.3 Beliefs: a private, imperfect picture of the world
- Each survivor holds their own **belief model**: where they *think* people, zombies and loot are,
  how dangerous places are, who is trustworthy.
- Beliefs decay and can be **wrong**. Mistakes, paranoia and misreads are features.

### 4.4 Memory
- Places (good loot, safe houses, water, where they were attacked).
- People (who helped, who robbed, who lied, who killed them).
- **Death memory:** after respawning they remember how and where they died.

### 4.5 Personality (traits that bias every decision)
Examples: cautious, reckless, patient, impulsive, friendly, paranoid, greedy, generous, cowardly,
brave, honest, deceitful, loner, social, vengeful, forgiving. Plus playstyle tendencies:
**sniper/overwatch**, **bandit/ambusher**, **hero/helper**, **looter/runner**, **hunter/woodsman**, **hermit**.

### 4.6 Decision-making
- **Needs** (food, water, warmth, rest, health, safety, social contact).
- **Utility scoring:** candidate actions are scored from needs, beliefs, personality, emotion and context.
- **Goal planning (GOAP-style):** long chains such as "get a rifle → need military base → need food,
  backpack and a safe route first → go at night through the treeline."
- **Emotions:** fear, stress, desperation, anger, morale. A starving, freezing survivor will do things
  a comfortable one never would.
- **Noise:** a small amount of randomness so people aren't perfectly predictable.

### 4.7 Reading other people
When a survivor sees someone, they judge from what's visible: weapon, clothing, gear quality,
movement (sneaking, sprinting, aiming), behaviour, words, and memory of that person.
Possible responses: hide, observe, follow, call out ("Friendly?"), demand hands up, trade,
team up, rob, flee, ignore, or shoot. Both can choose to pretend they didn't see each other.

### 4.8 Tactics from the terrain
Survivors analyse the land themselves:
- **Overwatch:** high ground with sightlines and cover over a town, road or hotspot.
- **Ambush:** building or cover with a view of a chokepoint (bridges, base entrances, pumps).
- **Routes:** treelines and valleys vs open fields and roads, based on risk tolerance and gear.
- **Combat:** cover, flanking, retreating, suppressing, chasing, tracking, finishing, looting the body.

### 4.9 Groups & society
- Alliances form and break naturally from trust, shared danger and favours.
- Groups share loot, follow plans, cover each other. Betrayal is possible.
- Feuds and revenge chains across lives.

### 4.10 Death & respawn
- Death is permanent for that **character life**: gear is left on the body.
- The survivor **respawns on the south/east coast** with nothing, keeping memories and relationships.
- Personality decides what they learn: repeat the known loot route, avoid the place they died,
  or go back for revenge and their gear.

### 4.11 Dynamic events
- **Helicopter crashes** (heard and seen as smoke for kilometres), and later more events.
- Every survivor who perceives an event decides for themselves whether it's worth the risk.

---

## 5. Dialogue

- **Above each survivor:** name; above that, the **latest line** they spoke.
- Older lines **float up and fade out**; the newest stays while the conversation continues.
- Lines are produced locally from context: mood, personality, relationship, situation, memories, needs.
  ("Hands where I can see them." / "I'm friendly, I'm friendly! Just need water." / "You. I remember you, Krasny Bor.")
- **Admin log:** every conversation and notable event, timestamped, filterable by survivor and area.
- Later: the **Claude director** can make important conversations and journal entries richer.

---

## 6. Survival Systems (deep)

- **Vitals:** health, blood, food, water, energy, stamina, body temperature, wetness.
- **Injuries:** bleeding (per wound), broken bones (limping), unconsciousness, shock.
- **Sickness:** food poisoning, contaminated water, wound infection, colds.
- **Food:** canned, fresh (spoils), cooked meat, foraging; cooking & boiling over campfires.
- **Water:** water pumps (towns), wells, rivers/lakes (must be boiled or risk sickness), containers.
- **Clothing:** insulation, rain protection, storage capacity, camouflage, armour.
- **Inventory:** weight and slots. Heavy loads slow movement and drain stamina.
- **Item condition:** pristine → worn → damaged → badly damaged → ruined.
- **Fuel:** from fuel station pumps; for generators (and later vehicles).
- **Generators:** need a spark plug + fuel; power one building.

---

## 7. Zombies (Infected)

- Fast **runners**, like DayZ: they sprint at you once they notice you, stumble and search when they lose you.
- Perception via **sight and sound**. Gunshots, running and doors attract them.
- **Density:** heavy in towns, cities and military areas; sparse in the wild.
- Groups drift; loud firefights can pull in a town's worth.
- Hits cause bleeding and sickness risk.

---

## 8. Observer Experience (UI on phone)

- **Camera:** top-down / 2.5D. Pan with a drag, pinch to zoom from street level to a full-map overview.
- **Tap a survivor** to follow them and see: vitals, mood, current goal & plan, what they think they know,
  inventory, relationships, life history (deaths, kills, friends).
- **Survivor list:** everyone alive, sortable (alive longest, most kills, best gear, nearest).
- **Event log** (conversations, deaths, events) and map markers for recent gunfire / crashes.
- **Atmosphere:** rain streaks, fog, night darkness with flashlight cones, wind in trees, muted palette.
- **While you were gone…** summary on return.
- Optional: speed controls (1×, 2×, 4×) for watching.

---

## 9. Technical Plan

- **Language/stack:** TypeScript + a 2D WebGL renderer (e.g. PixiJS), bundled with Vite.
- **Hosting:** GitHub Pages from this repo, installable as a PWA (home-screen app, offline).
- **Saving:** world state saved on the device (IndexedDB), auto-saved periodically.
- **World:** seeded procedural generation (height map → water → biomes → roads → settlements → props), streamed in **chunks**.
- **Simulation level-of-detail:**
  - Near camera: full simulation (step-by-step movement, line of sight, combat).
  - Far away: abstract simulation (travel, loot, encounters resolved with the same rules at coarse scale).
  - Offline catch-up uses the abstract simulation.
- **Simulation runs in a Web Worker** so rendering stays smooth on phones.
- **Future-proofing:** item, world-object and goal systems designed so **vehicles** and **base building**
  plug in later without rewrites.

---

## 10. Roadmap

Each stage ends with something you can open on your phone and watch.

1. ✅ **Prototype world.** Small generated map, camera (pan/zoom), day/night, weather basics, a few survivors with needs and simple perception.
   **Loot zones** with colour-gradient overlay, zone-based loot spawning, and the **hidden admin panel** to edit what spawns where.
2. ✅ **The brain.** *(done: aims & plans, terrain tactics, hold-ups, groups, betrayal, revenge, fear & morale)* Beliefs, memory, personality, utility + planning, reading people, terrain tactics, dialogue & log.
3. ✅ **Zombies & combat.** *(done: infected with sight/hearing/chase, melee & guns, ammo, bleeding, infection, firefights, hold-up escalation, group backup, gunshot reactions)* Infected AI, weapons, injuries, fights between survivors.
4. ✅ **Full Kostrova Oblast.** 20 × 20 km map, all landmarks, LOD simulation, offline catch-up, PWA install.
5. ✅ (mostly) **Deep survival & events.** *(done: cold/wet/clothing, campfires, heli crashes, trip planning. Still to do: cooking, sickness from dirty water, generators & fuel.)* Full medical/sickness/clothing systems, generators & fuel, heli crashes, respawn learning, groups.
6. **Expansions.** Vehicles, base building, the Claude director.

---

## 11. Out of scope (for now)
- Playing as a survivor.
- God powers / spawning tools (the game is about observing). The only exception is the hidden
  loot admin panel (2.9), which edits loot rules.
- Online multiplayer.

## 12. Inspirations
DayZ (survival feel, atmosphere, infected), RimWorld and Dwarf Fortress (emergent AI stories).
DayZero is its own game with its own world, names and art. It doesn't reuse any of their maps, locations or assets.
