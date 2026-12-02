// Local, context-driven dialogue. Lines are chosen from what the speaker feels, believes
// and remembers. (Later, the Claude director can rewrite important moments.)

import { Rng } from '../rng';

export type Tone = 'warm' | 'neutral' | 'wary' | 'hostile' | 'scared';

const L = {
  callout: {
    warm: ['Hey! Friendly! Don\'t shoot!', 'Hello there! I\'m friendly!', 'Friendly! Just passing through!'],
    neutral: ['Hey. You friendly?', 'You there. Friendly?', 'Who\'s that?'],
    wary: ['Stop right there. Who are you?', 'Don\'t come closer. Friendly?', 'Hands where I can see them.'],
    hostile: ['Keep walking.', 'Not one step closer.', 'Turn around. Now.'],
    scared: ['Please, I\'m friendly! I have nothing!', 'Don\'t hurt me, I\'m unarmed!', 'I\'m friendly, I swear!'],
  },
  reply: {
    warm: ['Friendly! Good to see a living face.', 'Yes, friendly. You\'re the first person I\'ve seen in hours.', 'Friendly. Relax, comrade.'],
    neutral: ['Friendly. Just looking for food.', 'Friendly. Keep your distance though.', 'I\'m friendly. What do you want?'],
    wary: ['...Friendly. Stay where you are.', 'Friendly, but I\'m watching you.', 'I don\'t want trouble.'],
    hostile: ['None of your business.', 'Walk away while you can.', 'I don\'t talk to strangers.'],
    scared: ['Friendly! Don\'t shoot!', 'I\'m friendly! Please!', 'I have nothing, I swear!'],
  },
  remember_good: ['{name}! You\'re still alive!', '{name}, it\'s me! Good to see you again.', 'Well, if it isn\'t {name}.'],
  remember_bad: ['{name}. I remember you.', 'You. I haven\'t forgotten.', '{name}... last time didn\'t go well.'],
  ask_water: ['Do you have any water? I\'m dying of thirst.', 'Please, any water? Anything?', 'Got anything to drink?'],
  ask_food: ['Any food to spare? I haven\'t eaten in days.', 'I\'m starving. Got anything?', 'Spare a can of something?'],
  give: ['Here, take this. {item}.', 'Take it. {item}. Don\'t make me regret it.', 'I have spare {item}. Here.'],
  refuse: ['Sorry, I need it myself.', 'Can\'t spare anything.', 'Find your own.'],
  thanks: ['Thank you. I won\'t forget this.', 'Spasibo. Really.', 'You\'re a good person. Rare these days.'],
  share_water: ['The pump in {place} still works.', 'There\'s working water in {place}.', 'Fill up at {place}, the pump is good.'],
  share_loot: ['Houses in {place} still had stuff when I passed.', '{place} wasn\'t picked clean yet.', 'Try {place}, there\'s loot there.'],
  warn_place: ['Stay away from {place}. Bad feeling about it.', 'Don\'t go to {place}. Someone\'s there.', 'Avoid {place}, trust me.'],
  ask_where: ['Where are you heading?', 'Which way are you going?', 'Going north?'],
  going_nw: ['North-west. Military stuff up there, they say.', 'Inland. The coast is picked clean.', 'North. Better gear up there.'],
  going_wander: ['Wherever there\'s food.', 'Just surviving, day by day.', 'Don\'t know yet.'],
  farewell_warm: ['Stay safe out there.', 'Good luck, friend.', 'Maybe see you around.'],
  farewell_cold: ['Don\'t follow me.', 'We\'re done here.', 'Go on then.'],
  night: ['It\'s getting dark. Be careful.', 'Too dark to be out here.'],
  holdup: ['Hands up! Don\'t move!', 'Stop right there. Hands where I can see them!', 'Freeze! Don\'t even think about it.', 'On your knees. Now!'],
  holdup_revenge: ['Remember me, {name}? Hands up.', 'Hello again, {name}. My turn now.', '{name}! Don\'t move. You owe me.'],
  demand: ['Drop the bag. Slowly.', 'Everything on the ground. Now.', 'Empty your pockets. Quick.'],
  comply: ['Okay, okay! Don\'t shoot!', 'Alright! Take it, just don\'t shoot!', 'Please… I\'m doing it, I\'m doing it!'],
  dismiss: ['Now walk away. Don\'t look back.', 'Go. And don\'t follow me.', 'Turn around and walk. Slowly.'],
  flee: ['No way!', 'Not today!', 'Forget it!'],
  chase: ['Get back here!', 'Run then, coward!', 'Next time I won\'t ask!'],
  standoff: ['I\'ve got a gun too. Walk away.', 'Think hard. I\'m armed as well.', 'You really want to try this?'],
  backoff: ['…Fine. Another day.', 'Easy. I\'m going.', 'Not worth it. Walk.'],
  propose: ['We\'d have better odds together.', 'Want to stick together for a while?', 'Two pairs of eyes are better than one. Team up?'],
  accept: ['Alright. Let\'s stick together.', 'Deal. Watch my back, I\'ll watch yours.', 'Sure. I\'m tired of being alone.'],
  decline: ['I work alone.', 'No offence, but no.', 'Better I go my own way.'],
  alert: ['Movement, {dir}!', 'Contact! {dir}!', 'Someone\'s out there, {dir}.', 'Get down! {dir}!'],
  share: ['Here, drink. You look terrible.', 'Take this. We need you on your feet.', 'Eat something. I\'ve got extra.'],
  follow_me: ['Stay close.', 'This way. Keep up.', 'Follow me.'],
  leaving: ['I\'m going my own way.', 'This isn\'t working. Good luck.', 'Time to split up.'],
  rain: ['This rain won\'t stop.', 'Soaked to the bone.'],
};

export type LineKey = keyof typeof L;

export function line(rng: Rng, key: LineKey, tone: Tone = 'neutral', vars: Record<string, string> = {}): string {
  const bank = L[key] as string[] | Record<Tone, string[]>;
  const arr = Array.isArray(bank) ? bank : bank[tone];
  let s = rng.pick(arr);
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
  return s;
}

const THOUGHTS = {
  thirsty: ['My mouth is like sand.', 'I need water, soon.', 'Water. Need water.'],
  hungry: ['My stomach is eating itself.', 'I need to find food.', 'Starving…'],
  tired: ['I can barely keep my eyes open.', 'Need to rest somewhere safe.'],
  explore: ['Better gear is inland. Keep moving.', 'Every house is a chance.', 'Stay off the open fields.'],
  heard: ['What was that?', 'Someone\'s near…', 'I heard something.'],
  sawPerson: ['Someone\'s there.', 'Movement. A person.', 'Is that a survivor?'],
  hide: ['They haven\'t seen me. Stay still.', 'Let them pass.', 'Don\'t move. Don\'t breathe.'],
  looted: ['Someone already cleared this place.', 'Door\'s open. Someone was here.', 'Picked clean.'],
  night: ['It\'s too dark. Find shelter.', 'Night. Nobody moves at night unless they have to.'],
  rest: ['Just a few hours of sleep…', 'Safe enough here. Rest.'],
  overwatch: ['Good view from here. Nobody gets past without me seeing.', 'Patience. They always come for the water.', 'Settle in. Watch the street.'],
  ambush: ['Sooner or later someone comes for water.', 'Quiet now. Wait for them.', 'Stay in the shadows. Let them come.'],
  scared: ['My hands won\'t stop shaking.', 'I can\'t do this.', 'Everyone out here wants me dead.'],
  lowMorale: ['What\'s even the point any more…', 'Another day. Same nightmare.', 'Just keep moving. Don\'t think.'],
  robbed: ['Took everything. Bastard.', 'I\'ll find you. I swear I\'ll find you.', 'Stupid. I should have run.'],
  betrayed: ['My pack… gone. And so is my "friend".', 'I trusted them. Never again.'],
};

export type ThoughtKey = keyof typeof THOUGHTS;
export function thought(rng: Rng, key: ThoughtKey) {
  return rng.pick(THOUGHTS[key]);
}
