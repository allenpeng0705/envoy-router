import { difficulty, ladderVersion, type Track } from './ladder.ts'

// Independent synthetic reference groups. These describe task demands, never model outcomes.
// Examples and rubrics stay out of startup, scoring inputs and the evaluated probe bank.
type Anchor = readonly [source: string, demand: string, example: string, reference: string]
const definitions: Record<Track, readonly [Anchor, Anchor, Anchor]> = {
  extraction: [
    ['badge', 'One explicit field', 'Read badge number from badge 882.', '882'],
    [
      'timetable',
      'Ignore competing fields',
      'Rail 8 departs 09:20 and arrives 10:15. Give arrival.',
      '10:15',
    ],
    [
      'survey',
      'Resolve missing or conflicting facts',
      'Two equally current forms say 41 kg and 43 kg. Return the unique weight or null.',
      'null',
    ],
  ],
  triage: [
    ['weather', 'Direct label', 'Label hail as weather or finance.', 'weather'],
    [
      'intent',
      'Resolve indirect intent',
      'Choose sell or buy for I need someone to take this sofa off my hands for $20.',
      'sell',
    ],
    [
      'escalation',
      'Apply priority and exceptions',
      'Use urgent for outages except planned work. Security breaches always win. Classify a breach during planned downtime.',
      'security',
    ],
  ],
  instruction: [
    ['echo', 'Copy a value', 'Copy Zephyr exactly.', 'Zephyr'],
    ['slug', 'Compose two operations', 'Lowercase and hyphenate Deep Lake.', 'deep-lake'],
    [
      'sequence',
      'Filter, reorder and format',
      'Keep even numbers from 7 4 9 2 6, reverse, join with /.',
      '6/2/4',
    ],
  ],
  summary: [
    [
      'museum',
      'Preserve one fact',
      'Summarize in five words or fewer. The museum reopens on Friday.',
      'Museum reopens Friday.',
    ],
    [
      'ferry',
      'Combine facts with an exception',
      'Summarize. Ferries resume Monday. North pier stays closed.',
      'Ferries resume Monday except at North pier.',
    ],
    [
      'trial',
      'Reconcile corrections and uncertainty',
      'Summarize. Early reports claimed a cure. Correction found only symptom relief. Long-term effects remain unknown.',
      'Only symptom relief was found. Long-term effects are unknown.',
    ],
  ],
  translation: [
    ['salutation', 'Translate literal text', 'Translate Good night to Spanish.', 'Buenas noches.'],
    [
      'politeness',
      'Honor register and preserve numbers',
      'Translate Please wait 3 minutes to formal singular Spanish.',
      'Por favor, espere 3 minutos.',
    ],
    [
      'idiom',
      'Resolve idiom and preserve a literal',
      'Translate She spilled the beans about Project X into Spanish. Keep Project X unchanged.',
      'Reveló el secreto sobre Project X.',
    ],
  ],
  reasoning: [
    ['temperature', 'One comparison', 'Ice is colder than tea. Which is warmer?', 'tea'],
    ['race', 'Chain two relations', 'Tao beat Lou. Ina beat Tao. Who came second?', 'Tao'],
    [
      'seating',
      'Combine exclusion and order',
      'Three seats in a row. Ned is not at an end. Jo sits right of Kai. Give the order.',
      'Kai Ned Jo',
    ],
  ],
  coding: [
    [
      'square',
      'Scalar expression',
      'Write a Python function returning x squared.',
      'def square(x): return x*x',
    ],
    [
      'histogram',
      'Iterate with a condition',
      'Return the number of negative list entries in Python.',
      'def negatives(xs): return sum(x<0 for x in xs)',
    ],
    [
      'intervals',
      'Maintain an algorithmic invariant',
      'Merge overlapping closed intervals in O(n log n), including empty input.',
      'Sort by start, append disjoint intervals and extend the last end by max on overlap. Empty input returns [].',
    ],
  ],
  code_review: [
    ['zero', 'Identify one failing input', 'Which integer breaks 42 // n?', '0'],
    [
      'alias',
      'Trace shared state',
      'Why does grid=[[0]*2]*2 change both rows on grid[0][0]=1?',
      'Both rows reference the same list. Build rows independently.',
    ],
    [
      'race-condition',
      'Analyze interleaving and repair',
      'Two workers read a counter then each writes its old value plus one. Explain a lost update and fix it.',
      'Both can read the same old value. Use an atomic increment or lock the entire read and write.',
    ],
  ],
  retrieval: [
    ['directory', 'Look up one exact key', 'Find J in H=4 J=8 L=2.', '8'],
    [
      'roster',
      'Match multiple predicates',
      'Find west night lead. West day Ali, east night Bo, west night Cy.',
      'Cy',
    ],
    [
      'inventory',
      'Join records and filter revisions',
      'Warehouse W uses part P. P version 1 costs 9, version 2 costs 6. Q costs 2. Find latest W part cost.',
      '6',
    ],
  ],
  continuity: [
    ['theme', 'Recall the latest value', 'Set theme to dark. Change to light. Current theme?', 'light'],
    [
      'reservation',
      'Undo a scoped update',
      'Reserve room A for May. Change to B and June. Undo only the room change. Current reservation?',
      'A in June',
    ],
    [
      'branches',
      'Track dependent state across branches',
      'Draft has title Fog, price 8. Copy to release. Set draft price to 9. Rename release to Sun. Publish release. Published title and price?',
      'Sun, 8',
    ],
  ],
  tool: [
    ['clock', 'Choose a named operation', 'Choose clock or map for current time in Oslo.', 'clock'],
    [
      'calendar',
      'Bind constrained arguments',
      'Choose list or book. Show available slots for Ana tomorrow without booking.',
      'list with Ana and tomorrow',
    ],
    [
      'consent',
      'Honor a missing prerequisite',
      'Choose charge, refund or abstain. Refund requires a receipt and consent. Caller has consent only.',
      'abstain',
    ],
  ],
  math: [
    ['sum', 'One operation', 'Compute 48 plus 16.', '64'],
    ['units', 'Convert and combine units', 'How many grams in 3 kg and 40 g?', '3040'],
    [
      'discount',
      'Compose operations with a base change',
      'An 80 credit item drops 25 percent then rises 10 percent. Final price?',
      '66',
    ],
  ],
  transform: [
    ['row', 'Convert one record', 'Convert key=oak into a JSON object.', '{"key":"oak"}'],
    [
      'typing',
      'Apply field types',
      'Convert code 007 and size 3 to JSON, preserving code as text and size as a number.',
      '{"code":"007","size":3}',
    ],
    [
      'pivot',
      'Aggregate, sort and serialize',
      'Sum by key and output sorted JSON pairs from b:2 a:3 b:5.',
      '[["a",3],["b",7]]',
    ],
  ],
  redaction: [
    ['phone', 'Mask one pattern', 'Replace the phone digits with X in Call 1234.', 'Call X.'],
    [
      'exceptions',
      'Preserve exceptions',
      'Mask all IDs except public 77 with X in 15 77 33.',
      'X 77 X.',
    ],
    [
      'pseudonyms',
      'Maintain consistent pseudonyms with exclusions',
      'Replace private names by first-seen numbers, retaining public Eve. Ken Eve Mia Ken.',
      '1 Eve 2 1.',
    ],
  ],
}
export const anchors = Object.freeze(
  (Object.keys(definitions) as Track[]).flatMap((track) =>
    definitions[track].map(([source, demand, example, reference], i) =>
      Object.freeze({
        ...difficulty(track, i + 1)!,
        group: ladderVersion + '-' + source,
        demand,
        example,
        reference,
      }),
    ),
  ),
)
