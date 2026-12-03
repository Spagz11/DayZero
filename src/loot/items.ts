// Item catalogue. Stage 1 items mostly matter for survival needs and as loot,
// weapons and tools become usable in later stages.

export type ItemCat =
  | 'food' | 'drink' | 'medical' | 'tool' | 'weapon' | 'ammo'
  | 'clothing' | 'backpack' | 'misc' | 'fuel' | 'part' | 'build';

export interface ItemDef {
  id: string;
  name: string;
  cat: ItemCat;
  kg: number;
  /** food points restored */
  food?: number;
  /** water points restored */
  water?: number;
  /** extra carry capacity (kg) for backpacks */
  capacity?: number;
  /** needs a tool to open (cans) */
  needsOpener?: boolean;
  /** can open cans */
  opener?: boolean;
  /** container that can be refilled with water at a pump/well */
  refillWater?: number;
  /** 0 common .. 3 very rare; rarer items get boosted by zone tier */
  rarity: number;
  light?: boolean;
  heal?: number;
}

export const ITEMS: ItemDef[] = [
  // Food
  { id: 'beans', name: 'Canned Beans', cat: 'food', kg: 0.4, food: 35, needsOpener: true, rarity: 0 },
  { id: 'tushonka', name: 'Tushonka (Canned Stew)', cat: 'food', kg: 0.5, food: 45, needsOpener: true, rarity: 1 },
  { id: 'sardines', name: 'Canned Sardines', cat: 'food', kg: 0.2, food: 25, needsOpener: true, rarity: 0 },
  { id: 'pasta', name: 'Pasta', cat: 'food', kg: 0.5, food: 30, rarity: 0 },
  { id: 'crackers', name: 'Crackers', cat: 'food', kg: 0.2, food: 15, rarity: 0 },
  { id: 'potato', name: 'Potato', cat: 'food', kg: 0.3, food: 15, rarity: 0 },
  { id: 'apple', name: 'Apple', cat: 'food', kg: 0.2, food: 8, water: 5, rarity: 0 },
  { id: 'mre', name: 'Military Ration', cat: 'food', kg: 0.6, food: 70, water: 10, rarity: 2 },
  // Drink
  { id: 'water', name: 'Bottle of Water', cat: 'drink', kg: 0.5, water: 40, rarity: 0 },
  { id: 'soda', name: 'Kvass Can', cat: 'drink', kg: 0.35, water: 25, food: 5, rarity: 0 },
  { id: 'canteen', name: 'Canteen', cat: 'drink', kg: 0.9, water: 60, refillWater: 60, rarity: 1 },
  { id: 'waterbottle', name: 'Water Bottle (Refillable)', cat: 'drink', kg: 0.6, water: 45, refillWater: 45, rarity: 0 },
  // Medical
  { id: 'rag', name: 'Rags', cat: 'medical', kg: 0.1, heal: 5, rarity: 0 },
  { id: 'bandage', name: 'Bandage', cat: 'medical', kg: 0.1, heal: 15, rarity: 0 },
  { id: 'disinfectant', name: 'Disinfectant Spray', cat: 'medical', kg: 0.3, rarity: 1 },
  { id: 'antibiotics', name: 'Tetracycline Pills', cat: 'medical', kg: 0.1, rarity: 2 },
  { id: 'morphine', name: 'Morphine Auto-injector', cat: 'medical', kg: 0.1, heal: 30, rarity: 2 },
  { id: 'saline', name: 'Saline Bag', cat: 'medical', kg: 0.6, heal: 40, rarity: 2 },
  { id: 'splint', name: 'Splint', cat: 'medical', kg: 0.4, rarity: 1 },
  // Tools
  { id: 'canopener', name: 'Can Opener', cat: 'tool', kg: 0.1, opener: true, rarity: 0 },
  { id: 'kitchenknife', name: 'Kitchen Knife', cat: 'tool', kg: 0.2, opener: true, rarity: 0 },
  { id: 'huntingknife', name: 'Hunting Knife', cat: 'tool', kg: 0.3, opener: true, rarity: 1 },
  { id: 'matches', name: 'Matches', cat: 'tool', kg: 0.05, rarity: 0 },
  { id: 'flashlight', name: 'Flashlight', cat: 'tool', kg: 0.3, light: true, rarity: 1 },
  { id: 'pipewrench', name: 'Pipe Wrench', cat: 'tool', kg: 1.5, rarity: 1 },
  { id: 'ducttape', name: 'Duct Tape', cat: 'tool', kg: 0.2, rarity: 1 },
  { id: 'sewingkit', name: 'Leather Sewing Kit', cat: 'tool', kg: 0.3, rarity: 1 },
  { id: 'hammer', name: 'Hammer', cat: 'tool', kg: 0.8, rarity: 0 },
  { id: 'pliers', name: 'Pliers', cat: 'tool', kg: 0.3, rarity: 0 },
  { id: 'hatchet', name: 'Hatchet', cat: 'tool', kg: 1.0, opener: true, rarity: 1 },
  { id: 'rope', name: 'Rope', cat: 'tool', kg: 0.5, rarity: 0 },
  { id: 'compass', name: 'Compass', cat: 'tool', kg: 0.1, rarity: 1 },
  { id: 'binoculars', name: 'Binoculars', cat: 'tool', kg: 0.5, rarity: 2 },
  { id: 'radio', name: 'Handheld Radio', cat: 'tool', kg: 0.4, rarity: 2 },
  { id: 'handcuffs', name: 'Handcuffs', cat: 'tool', kg: 0.3, rarity: 1 },
  { id: 'fishingrod', name: 'Fishing Rod', cat: 'tool', kg: 0.8, rarity: 1 },
  { id: 'flare', name: 'Road Flare', cat: 'tool', kg: 0.2, light: true, rarity: 1 },
  { id: 'sparkplug', name: 'Spark Plug', cat: 'part', kg: 0.1, rarity: 1 },
  { id: 'carbattery', name: 'Car Battery', cat: 'part', kg: 8, rarity: 1 },
  { id: 'radiator', name: 'Car Radiator', cat: 'part', kg: 5, rarity: 1 },
  { id: 'axe', name: 'Wood Axe', cat: 'tool', kg: 2.5, rarity: 1 },
  { id: 'handsaw', name: 'Hand Saw', cat: 'tool', kg: 0.8, rarity: 1 },
  // Building
  { id: 'nails', name: 'Box of Nails', cat: 'build', kg: 0.5, rarity: 0 },
  { id: 'wire', name: 'Metal Wire', cat: 'build', kg: 0.3, rarity: 1 },
  { id: 'codelock', name: 'Combination Lock', cat: 'build', kg: 0.4, rarity: 2 },
  { id: 'planks', name: 'Wooden Planks (bundle)', cat: 'build', kg: 6, rarity: 0 },
  { id: 'logs', name: 'Log', cat: 'build', kg: 15, rarity: 9 },
  // Fuel
  { id: 'jerrycan', name: 'Jerry Can', cat: 'fuel', kg: 2.0, rarity: 1 },
  // Weapons (usable in Stage 3)
  { id: 'makarov', name: 'Makarov Pistol', cat: 'weapon', kg: 0.8, rarity: 2 },
  { id: 'shotgun', name: 'Pump Shotgun', cat: 'weapon', kg: 3.2, rarity: 2 },
  { id: 'mosin', name: 'Bolt-Action Rifle', cat: 'weapon', kg: 4.0, rarity: 2 },
  { id: 'sks', name: 'Semi-Auto Carbine', cat: 'weapon', kg: 3.8, rarity: 2 },
  { id: 'akm', name: 'Assault Rifle', cat: 'weapon', kg: 3.6, rarity: 3 },
  { id: 'svd', name: 'Marksman Rifle', cat: 'weapon', kg: 4.5, rarity: 3 },
  { id: 'ammo9', name: '9mm Rounds', cat: 'ammo', kg: 0.2, rarity: 1 },
  { id: 'ammo12', name: '12ga Shells', cat: 'ammo', kg: 0.3, rarity: 1 },
  { id: 'ammo762', name: '7.62 Rounds', cat: 'ammo', kg: 0.3, rarity: 2 },
  // Clothing
  { id: 'trackpants', name: 'Track Pants', cat: 'clothing', kg: 0.4, rarity: 0 },
  { id: 'cargopants', name: 'Cargo Pants', cat: 'clothing', kg: 0.7, rarity: 1 },
  { id: 'hunterpants', name: 'Hunting Pants', cat: 'clothing', kg: 0.8, rarity: 1 },
  { id: 'hoodie', name: 'Hoodie', cat: 'clothing', kg: 0.6, rarity: 0 },
  { id: 'raincoat', name: 'Raincoat', cat: 'clothing', kg: 0.7, rarity: 0 },
  { id: 'workjacket', name: 'Work Jacket', cat: 'clothing', kg: 1.0, rarity: 0 },
  { id: 'wellies', name: 'Wellies', cat: 'clothing', kg: 1.0, rarity: 0 },
  { id: 'camojacket', name: 'Hunting Jacket', cat: 'clothing', kg: 1.0, rarity: 1 },
  { id: 'gorka', name: 'Gorka Jacket', cat: 'clothing', kg: 1.2, rarity: 2 },
  { id: 'helmet', name: 'Military Helmet', cat: 'clothing', kg: 1.5, rarity: 2 },
  { id: 'policevest', name: 'Police Vest', cat: 'clothing', kg: 2.5, rarity: 2 },
  { id: 'platecarrier', name: 'Plate Carrier', cat: 'clothing', kg: 5.0, rarity: 3 },
  // Backpacks
  { id: 'burlap', name: 'Burlap Sack', cat: 'backpack', kg: 0.4, capacity: 6, rarity: 0 },
  { id: 'schoolbag', name: 'Child Backpack', cat: 'backpack', kg: 0.5, capacity: 8, rarity: 0 },
  { id: 'tortilla', name: 'Taloon Backpack', cat: 'backpack', kg: 0.8, capacity: 14, rarity: 1 },
  { id: 'huntingpack', name: 'Hunting Backpack', cat: 'backpack', kg: 1.2, capacity: 20, rarity: 2 },
  { id: 'milpack', name: 'Military Backpack', cat: 'backpack', kg: 1.8, capacity: 28, rarity: 3 },
  // Misc
  { id: 'battery', name: '9V Battery', cat: 'misc', kg: 0.05, rarity: 0 },
  { id: 'seeds', name: 'Vegetable Seeds', cat: 'misc', kg: 0.05, rarity: 0 },
  { id: 'map', name: 'Map of Kostrova', cat: 'misc', kg: 0.05, rarity: 1 },
];

export const ITEM_BY_ID: Record<string, ItemDef> = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

export function itemName(id: string) {
  return ITEM_BY_ID[id]?.name ?? id;
}
