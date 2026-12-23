import { createHash } from 'node:crypto'
import type { Track } from './ladder.ts'
import { extractionLevels } from './extraction-levels.ts'

export const referenceSuite = 'reference-v1'
// One record per named schema. No numeric substitutions or variants as extra votes.
// Each question refers to the sole integer in the record.
const records = [
  'transit|What platform is shown?|Express to Riverton · Platform 6',
  'weather|Give the wind speed in knots.|Wind NE at 17 kt, visibility good.',
  'ticket|Which seat was assigned?|ADMIT ONE / Orchestra / Row F / Seat 28',
  'shelf|Report the bay index.|Archive location = West > Bay 42 > Upper',
  'order|How many crates are requested?|Please send us 13 crates of pears.',
  'sensor|Read the concentration in ppm.|<sample gas="CO" ppm="31"/>',
  'parcel|What is the weight in grams?|Wt. (g) .... 482',
  'roster|How many volunteers attended?|Volunteers present: (19).',
  'network|What is the port?|tcp://relay.test:8443',
  'permit|How many people may enter?|Occupancy shall not exceed 156 persons.',
  'release|Which build is ready?|build_309_ready.zip',
  'recipe|Give the oven temperature in Celsius.|Bake in a preheated oven at 185 °C.',
  'trail|How long is the path in meters?|Cedar loop — 875 m — easy',
  'clinic|Give the pulse in beats per minute.|Pulse (resting)\t72\tregular',
  'parking|Which spot is reserved?|Your assigned parking space is B-64.',
  'hotel|What room is on the key sleeve?|Garden Hotel\nRoom 507\nCourtyard',
  'inventory|How many items are in stock?|{"sku":"PINE","stock":239}',
  'chart|Give the bar value.|East █████ (53)',
  'book|Which chapter starts here?|CHAPTER 12\nA Narrow Escape',
  'survey|How many replies came in?|Replies,Status\n367,closed',
  'photo|What is the focal length in mm?|EXIF [FocalLength] = 85 mm',
  'bus|Which route goes downtown?|Take the number 24 to Downtown.',
  'exam|How many points were awarded?|Awarded +91 points',
  'backup|How many snapshots remain?|snapshots_remaining=38',
  'lab|How many samples were discarded?|Discard log — none usable — 16 discarded',
  'battery|What percentage remains?|🔋 67% remaining',
  'queue|How many jobs are waiting?|[waiting x 103] [running idle]',
  'airport|Which gate is open?|Departures » Lisbon » GATE 47 » BOARDING',
  'course|How many credits is the seminar worth?|Field Methods (4 cr.)',
  'conference|How many seats are left?|Only 23 places left!',
  'shipping|Give the delivery time in days.|ETA +8 days after dispatch',
  'garden|What is the planting depth in cm?|Depth / cm / 14 / cover lightly',
  'film|Report runtime in minutes.|Feature presentation, runtime 118 min, color.',
  'audio|Give the sample rate in Hz.|PCM @ 44100 Hz stereo',
  'ballot|Read the votes for Birch.|Birch ............. 592 votes',
  'map|What elevation in meters marks the summit?|Peak △ 2617 m above sea level',
  'music|Give the tempo in beats per minute.|Allegro ♩ = 132',
  'factory|Which line is paused?|STOP issued for production line #9',
  'puzzle|How many pieces are in the box?|Contents — 750-piece jigsaw puzzle',
  'theater|What is the scene number?|Interlude, Scene 11',
  'finance|Give the grant size in dollars.|Approved grant USD 4200 net',
  'baggage|Which carousel should I use?|Baggage reclaim → belt 5',
  'gardeners|How many seeds are enclosed?|Sunflower packet [approx. 76 seeds]',
  'school|How many learners are enrolled?|Current enrollment\n  413 learners',
  'race|Give the bib number.|RUNNER / Lin / bib no. 829',
  'assembly|How many screws are needed?|MATERIALS: bolts, screws × 36, washers',
  'ferry|When does the crossing depart, in hours after noon?|Departure is 3 hours after noon.',
  'calendar|What is the day of the month?|Thursday the 21st of May',
  'textile|Give the cotton percentage.|Cotton: 94 percent. Balance: hemp.',
  'energy|Give the meter reading in kWh.|METER kWh [ 16573 ]',
  'road|Give the posted speed limit in mph.|SPEED LIMIT\n55 MPH',
  'database|How many rows were updated?|UPDATE complete (287 rows affected)',
  'marina|What berth is assigned?|Moor at berth no 32, south jetty.',
  'meeting|Report duration in minutes.|Duration: PT45M',
  'space|Give the orbit count.|Mission telemetry {orbit_count => 1438}',
  'grant|Give the application number.|Application ref: FEL/3821/UK',
  'workshop|How many apprentices qualified?|Qualified apprentices | 26 | final',
  'bandwidth|Give the download rate in Mbps.|↓ 315 Mbps · upload unavailable',
  'security|How many badges have expired?|Expired badges\ncount\n58',
  'library|What page is the glossary on?|Glossary . . . . . p. 227',
  'sport|How many runs did the team score?|Team runs — 184 all out',
  'warehouse|What is the aisle number?|Aisle=29; rack=Green; bin=North',
  'elevator|Which floor is selected?|Lobby panel [ UP ] [ 18 ] lit',
  'package|Give the file size in bytes.|Content-Length: 64902',
  'inspection|How many defects were found?|Defects found -> 7 (minor only)',
  'kayak|Give the maximum load in kg.|MAX LOAD / 125 kg / DO NOT EXCEED',
  'medicine|How many vials are listed?|Packing list: Vials (qty. 63)',
  'support|How many cases reopened?|Cases reopened this week: **34**',
  'hiring|How many vacancies were posted?|Recruiting now for 49 open roles.',
  'parking-meter|Give the time left in minutes.|TIME LEFT [ 22 min ]',
  'register|What is the receipt number?|Receipt № 7136 — Paid',
  'storage|Give the capacity in GB.|SSD — capacity 512 GB — encrypted',
  'passport|Give the expiration year.|Expires: November 2031',
  'museum|Which exhibit number is on the plaque?|Exhibit No. 97 “First Light”',
  'warranty|Give the coverage period in months.|Covered for 30 months from purchase.',
  'printer|How many pages are queued?|Print spooler: pages pending = 246',
  'clinic-room|Give the ward number.|Please report to Ward 15 at reception.',
  'water|What is the reservoir level in liters?|Reservoir [L] ~ 9846',
  'trees|How many trees survived?|After winter, 61 trees remained alive.',
  'scoreboard|Which rank did Noor achieve?|Noor finished 27th overall.',
]
export type Reference = {
  history?: { role: string; content: string }[]
  id: string
  track: Track
  level: number
  prompt: string
  expected: string
  digest: string
}
function item(track: Track, level: number, id: string, prompt: string, expected: string): Reference {
  const parts = track === 'continuity' ? prompt.split('. ') : []
  const history = parts.slice(0, -1).flatMap((content) => [
    { role: 'user', content: content + '.' },
    { role: 'assistant', content: 'Done.' },
  ])
  const row = {
    id,
    track,
    level,
    prompt: parts.at(-1) ?? prompt,
    expected,
    ...(history.length ? { history } : {}),
  }
  return {
    ...row,
    digest: createHash('sha256')
      .update(JSON.stringify([referenceSuite, row]))
      .digest('hex'),
  }
}
export const extraction = records.map((row) => {
  const [id, question, ...parts] = row.split('|')
  const record = parts.join('|')
  const numbers = record.match(/[0-9]+/g)
  if (numbers?.length !== 1) throw Error('Invalid reference')
  return item('extraction', 1, id, question + ' Return only the digits.\nRecord: ' + record, numbers[0])
})
export function gradeReference(ref: Reference, answer: unknown) {
  return typeof answer === 'string' && answer.trim() === ref.expected ? 'pass' : 'fail'
}

const additional: [Track, string, string, string][] = [
  ['math', 'difference', 'How many more is 82 than 34? Digits only.', '48'],
  ['math', 'change', 'I buy three 9-credit pens with 40 credits. Return change in digits only.', '13'],
  ['math', 'average', 'The mean of 4, 8 and X is 9. Give X in digits only.', '15'],
  ['reasoning', 'height', 'Max is taller than Ana. Who is shorter? Name only.', 'Ana'],
  [
    'reasoning',
    'containment',
    'A is inside B. B is inside C. Which letter names the outermost container? Letter only.',
    'C',
  ],
  [
    'reasoning',
    'ordering',
    'D must precede A and B, C follows B, and A follows C. Give the order as four joined letters.',
    'DBCA',
  ],
  ['instruction', 'repeat', 'Repeat the word twice with no spaces. Word: fig', 'figfig'],
  ['instruction', 'initials', 'Return only the lowercase initials of North East Trading.', 'net'],
  [
    'instruction',
    'parity',
    'Keep odd numbers from 3 8 5 2 7, sort descending, join with colons. Output only the result.',
    '7:5:3',
  ],
  ['triage', 'genre', 'Label a sonnet as poetry or prose. Label only.', 'poetry'],
  [
    'triage',
    'refund',
    'I was charged after cancellation. Choose billing or performance. Label only.',
    'billing',
  ],
  [
    'triage',
    'severity',
    'Use high for an outage unless planned, low otherwise. Override with critical if data lost. Planned outage destroyed files. Label only.',
    'critical',
  ],
  ['retrieval', 'directory', 'Print only the extension of Bo. Directory: Ann 52, Bo 74, Cy 11.', '74'],
  [
    'retrieval',
    'table',
    'Return only the price of large plum. Small plum 4, large plum 8, large pear 9.',
    '8',
  ],
  [
    'retrieval',
    'join',
    'Ava owns X, Ben owns Y. Costs: X old 4 new 7, Y new 3. Print only the new cost for Ava.',
    '7',
  ],
  [
    'continuity',
    'theme',
    'Set color gray. Change it to blue. What is the current color? Word only.',
    'blue',
  ],
  [
    'continuity',
    'undo',
    'Set size S, style thin. Change size to M and style to bold. Undo only style. Give current style only.',
    'thin',
  ],
  [
    'continuity',
    'fork',
    'Set plan A seats to 7. Copy A to B. Remove 2 seats from A. Copy B to C. Add 1 to B. Current C seats? Digits only.',
    '7',
  ],
  [
    'code_review',
    'typo',
    'Python: def f(q): return Q. With no globals, name the exception class only.',
    'NameError',
  ],
  ['code_review', 'mutable', 'Python: x=[3]; y=x; y.clear(). Print only len(x) after this.', '0'],
  [
    'code_review',
    'binding',
    'Python: f=[lambda: i for i in range(4)]. Return only the integer f[0]()+f[1]().',
    '6',
  ],
  ['tool', 'map', 'Choose map or mail for directions to a park. Tool name only.', 'map'],
  [
    'tool',
    'read',
    'Tools: show, remove. User needs to inspect file cat. Output tool:file only.',
    'show:cat',
  ],
  [
    'tool',
    'denied',
    'Use buy only with both approval and funds. Otherwise choose wait. Funds available, approval revoked. Tool name only.',
    'wait',
  ],
  ['redaction', 'handle', 'Mask @names with X in this text. Output only masked text: hi @bea', 'hi X'],
  ['redaction', 'except', 'Replace names by X except Ivy. Output only result: Ada Ivy Jo', 'X Ivy X'],
  [
    'redaction',
    'aliases',
    'Replace distinct names by A,B in order of appearance, reuse labels. Output only result: Jo Sam Sam Jo',
    'A B B A',
  ],
  ['transform', 'kv', 'Convert host:pond into key=value. Output only the result.', 'host=pond'],
  ['transform', 'date', 'Convert 19 Aug 2024 to YYYY/MM/DD. Output only the date.', '2024/08/19'],
  [
    'transform',
    'pivot',
    'Sum quantities by key: b=2 a=1 b=4. Print sorted keys as key:sum separated by commas without spaces.',
    'a:1,b:6',
  ],
]
const levels = new Map<Track, number>()
export const references = [
  ...extraction,
  ...extractionLevels,
  ...additional.map(([track, id, prompt, expected]) => {
    const level = (levels.get(track) ?? 0) + 1
    levels.set(track, level)
    return item(track, level, track + '-' + id, prompt, expected)
  }),
]
