/* Levels as data. win = [column, row, width, height] on the 3 m terrain grid; drop and home in metres on the map.
 * Results compare two full simulations of the same storm: the player's, and one with no action. */
(function (root) {
'use strict';
const END = 1500, LAND = 480;           // seconds of storm; the drop lands after 8 minutes
const pct = (a, b) => b ? Math.round(100 * (b - a) / b) : 0;
const LEVELS = [
  { id: 'litter', title: 'Clear the way', theme: 'Litter and blocked drains', win: [300, 30, 170, 170], rain: 55, clog: .95, drop: [1098, 330],
    tools: { clean: 6 }, target: 30,
    brief: 'Every drain inlet here is choked with litter. Your crew can clear 6 before the storm.',
    goal: 'Cut deep street flooding by 30%.',
    hint: 'Clear the inlets where water gathers. High, dry streets do not need them.',
    score: (m, b) => ({ win: pct(m.wet, b.wet) >= 30, rows: [['Street under more than 15 cm', b.wet, m.wet, 'm²', -1], ['Homes with water over the doorstep', b.flooded, m.flooded, '', -1], ['Rain carried off by inlets', b.piped, m.piped, 'm³', 1]],
      line: `${Math.max(0, pct(m.wet, b.wet))}% less deep flooding. You needed 30%.` }),
    pledges: ['I will keep wrappers and bottles out of street drains.', 'I will report one blocked drain on my street this month.', 'I will separate my waste so less of it reaches the road.'] },
  { id: 'catch', title: 'Catch it', theme: 'Rainwater harvesting', win: [120, 0, 180, 190], rain: 70, clog: .3, drop: [560, 200],
    tools: { garden: 3, pit: 2, pave: 2 }, target: 70,
    brief: 'Bengaluru East draws 161% of the groundwater it can safely use in a year. This rain could refill the ground. Instead it runs off to the drain within minutes.',
    source: { text: 'Central Ground Water Board, 2020 assessment, via bharatlas', url: 'https://bharatlas.com/view/cgwb_gw_extraction' },
    goal: 'Catch 70 m³ more rain than doing nothing. That is about 7 water tankers.',
    hint: 'A garden on a dry hilltop catches only its own rain. Put it where a stream already runs.',
    score: (m, b) => { const c = m.caught - b.caught; return { win: c >= 70, rows: [['Rain caught or soaked in', b.caught, m.caught, 'm³', 1], ['Water still on the streets', b.street, m.street, 'm³', -1], ['Rain lost downstream', b.gone, m.gone, 'm³', -1]],
      line: `${Math.max(0, Math.round(c))} m³ extra caught. You needed 70.` }; },
    pledges: ['I will ask about a recharge pit where I live.', 'I will keep one patch of soil unpaved.', 'I will store roof water this monsoon.'] },
  { id: 'neighbour', title: 'Good neighbour', theme: 'Flood-safe building', win: [420, 15, 170, 180], rain: 60, clog: .95, drop: [1567, 127], home: 1600,
    tools: { wall: 4, clean: 8, garden: 2 }, target: 0,
    brief: 'The marked home floods in every big storm. A wall is the quick fix, but the water has to go somewhere.',
    goal: 'Keep the home’s doorstep dry without making water deeper at any other home.',
    hint: 'Look uphill of the home. Water that enters an inlet there never arrives.',
    score: (m, b, L) => { const h = L.home, d = 100 * m.homes.get(h), d0 = 100 * b.homes.get(h); let worse = 0; for (const [k, v] of m.homes) if (k !== h && v > b.homes.get(k) + .01) worse++;
      return { win: d < 15 && !worse, worse, rows: [['Water at the marked home', d0, d, 'cm', -1], ['Neighbours left with deeper water', 0, worse, 'homes', -1], ['Homes with water over the doorstep', b.flooded, m.flooded, '', -1]],
        line: d >= 15 ? `Water reached ${d.toFixed(1)} cm at the marked home. The doorstep is 15 cm high.` : worse ? `The marked home stayed dry, but ${worse} neighbour${worse > 1 ? 's' : ''} got deeper water.` : 'The home stayed dry and no neighbour paid for it.' }; },
    pledges: ['I will talk to my neighbours before raising my plot or ramp.', 'I will not cover or build over a drain.', 'I will leave a gap for water when I build a ramp.'] },
  { id: 'free', title: 'Free play', theme: 'Any street, any obstacle', win: null, rain: 70, clog: .3, drop: [1290, 210],
    tools: { bump: 99, object: 99, wall: 99, litter: 99, clean: 99, garden: 99, pit: 99, pave: 99 },
    brief: 'Pick any spot and any obstacle. You can add more while the drop is moving.', goal: 'See how far your drop can travel.', hint: 'Put a speed breaker across the street just below the drop.' },
];
const api = { LEVELS, END, LAND };
root.DropLevels = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
