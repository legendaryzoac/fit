// The coach's tools. Every one of them runs in the browser, where the
// athlete's data and the progression engine already live: this Lambda only
// relays the calls. The list renders ahead of the system prompt in the
// cached prefix, so its order and wording must stay stable.
//
// Schemas are strict (every object closed, every property required) so a
// small model cannot emit a malformed call; "not applicable" is a neutral
// value (empty string, 0, empty list, null) rather than a missing key. The
// browser still validates everything against the engine before acting.

import type Anthropic from '@anthropic-ai/sdk'

// The muscles the block editor can show as a focus (its FOCUS_CHOICES);
// anything else would be saved but could never be untoggled there.
const FOCUS_MUSCLES = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
]

// Exercises and set counts are the model's to choose. Rep windows, loads
// and effort are not: the engine derives them from the lift and the log
// (save the targets an athlete asks for on a composed session, below).
const EXERCISE_ROW = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'sets'],
  properties: {
    name: {
      type: 'string',
      description: 'Exercise name exactly as it appears in state.catalog.',
    },
    sets: { type: 'integer', description: 'Working sets, 1 to 6.' },
  },
} as const

// A row of a session the coach composes for today. Effort and reps stay
// the engine's unless the athlete asked for them ("keep RPE at 7", "sets
// of 10"); then they ride on the row and the engine works out the load.
const CUSTOM_EXERCISE_ROW = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'sets', 'rpe', 'reps'],
  properties: {
    ...EXERCISE_ROW.properties,
    rpe: {
      anyOf: [{ type: 'null' }, { type: 'number' }],
      description:
        'Target RPE for every set, 5 to 10 in half steps, only when the athlete asked for an effort (RPE 7, or 3 reps in reserve = RPE 7). Otherwise null.',
    },
    reps: {
      anyOf: [{ type: 'null' }, { type: 'integer' }],
      description:
        'Target reps per set, 1 to 30, only when the athlete asked for a rep count or the goal they named calls for one. Otherwise null. Never a weight: the engine works the load out from the log.',
    },
  },
} as const

// A cardio session's shape: one form covers a steady run (one round, no
// rest) and intervals. The engine builds the timer's sections from it.
const CARDIO_SPEC = {
  type: 'object',
  additionalProperties: false,
  required: ['warmup_min', 'work_sec', 'rest_sec', 'rounds', 'cooldown_min'],
  properties: {
    warmup_min: { type: 'integer', description: 'Easy warm-up minutes, 0 to 20.' },
    work_sec: {
      type: 'integer',
      description:
        'Seconds of each work bout, 10 to 7200. For a steady session this is the whole main effort (40 min easy = 2400).',
    },
    rest_sec: {
      type: 'integer',
      description: 'Seconds of rest between bouts, 0 to 900. 0 for a steady session.',
    },
    rounds: {
      type: 'integer',
      description: 'Number of work bouts, 1 to 30. 1 for a steady session.',
    },
    cooldown_min: { type: 'integer', description: 'Easy cool-down minutes, 0 to 20.' },
  },
} as const

export function agentTools(strict: boolean): Anthropic.Tool[] {
  const tools: Anthropic.Tool[] = [
    {
      name: 'get_exercise_history',
      description:
        'Look up the logged history of one exercise: recent sessions with every set (weight, reps, effort), the best estimated one-rep max and when it was set. Call this before answering any question about progress, stalls or records on a specific lift, and before proposing a weight for a lift that is not in state.lifts.',
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['exercise', 'sessions'],
        properties: {
          exercise: {
            type: 'string',
            description: 'Exercise name, as in state.catalog.',
          },
          sessions: {
            type: 'integer',
            description: 'How many of the most recent sessions to return, 1 to 12.',
          },
        },
      },
    },
    {
      name: 'get_training_log',
      description:
        'List the sessions logged in the last N days, oldest first: date, title, kind, minutes, session effort, and working sets per muscle. state.recent already holds the last 7 days; call this for longer windows, for example to judge what volume the athlete has tolerated over the past month before building a block.',
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['days'],
        properties: {
          days: { type: 'integer', description: 'Window length in days, 8 to 60.' },
        },
      },
    },
    {
      name: 'set_day_plan',
      description:
        "Set today's plan on the home screen. Call it whenever the athlete asks what to do today, asks to change today's plan, or reports something that changes it (time, energy, pain, equipment). It replaces the saved plan. Items are shown and started in the order given. The engine checks ids, exercise names and the per-session set cap and reports anything it changed or could not use.",
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['headline', 'rationale', 'items', 'custom_session', 'custom_cardio'],
        properties: {
          headline: {
            type: 'string',
            description:
              'Names the day in at most 6 words, for example "Push A, trimmed to 40 min" or "Rest day".',
          },
          rationale: {
            type: 'string',
            description:
              'One or two sentences on why this is the plan, citing the facts from state that decided it.',
          },
          items: {
            type: 'array',
            description:
              'What to do today, in order. An empty list means a pure rest day.',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['option_id', 'note', 'trim'],
              properties: {
                option_id: {
                  type: 'string',
                  description:
                    'An id from state.options, "custom" to place custom_session here, or "cardio" to place custom_cardio here.',
                },
                note: {
                  type: 'string',
                  description:
                    'Optional cue shown under the item, at most 12 words. Empty string for none.',
                },
                trim: {
                  type: 'object',
                  description:
                    'Adjustments to a planned or template strength session. Use the neutral values (0, false, empty list) when nothing changes, and for every non-strength item.',
                  additionalProperties: false,
                  required: [
                    'keep_first_exercises',
                    'drop_sets_per_exercise',
                    'hold_load',
                    'swaps',
                  ],
                  properties: {
                    keep_first_exercises: {
                      type: 'integer',
                      description:
                        'Keep only the first N exercises to fit the time available. 0 keeps all.',
                    },
                    drop_sets_per_exercise: {
                      type: 'integer',
                      description:
                        'Sets to take off each exercise: 0, 1 or 2. No exercise goes below one set.',
                    },
                    hold_load: {
                      type: 'boolean',
                      description:
                        "True to repeat last session's weights and reps instead of progressing today. Never in a deload week: the engine ignores it there.",
                    },
                    swaps: {
                      type: 'array',
                      description:
                        'Exercises to replace, for example around pain or missing equipment.',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['from', 'to'],
                        properties: {
                          from: {
                            type: 'string',
                            description: 'Exercise in the session to replace.',
                          },
                          to: {
                            type: 'string',
                            description:
                              'Replacement from state.catalog, same muscle. Empty string removes the exercise.',
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          custom_session: {
            description:
              'A strength session you composed for today, or null. With no block (state.open_training present) this is the default; while a block is running, only when nothing in state.options fits. It is placed by an item whose option_id is "custom"; without that item the call is rejected.',
            anyOf: [
              { type: 'null' },
              {
                type: 'object',
                additionalProperties: false,
                required: ['title', 'exercises'],
                properties: {
                  title: { type: 'string', description: 'Short session name.' },
                  exercises: { type: 'array', items: CUSTOM_EXERCISE_ROW },
                },
              },
            ],
          },
          custom_cardio: {
            description:
              'A cardio session you composed for today (a run, ride, row, intervals), or null. Use it when the athlete asks for cardio and no block day or timer template in state.options fits. It is placed by an item whose option_id is "cardio"; without that item the call is rejected.',
            anyOf: [
              { type: 'null' },
              {
                type: 'object',
                additionalProperties: false,
                required: ['title', 'cardio'],
                properties: {
                  title: {
                    type: 'string',
                    description: 'Short session name, for example "Easy run" or "Bike intervals".',
                  },
                  cardio: CARDIO_SPEC,
                },
              },
            ],
          },
        },
      },
    },
    {
      name: 'propose_block',
      description:
        'Propose a training block (mesocycle) once you know the days per week, session length, equipment, priorities and any cardio. Days may be strength days or cardio days. Also use it to change a block: send the whole block back with only the asked-for changes, with revise_active_block true when the block being changed is the one in state.block. The engine validates it against the weekly volume landmarks, the 8-set per-session cap, the exercise catalog and the cardio limits, and returns weekly sets per muscle with their zones plus anything it clamped or rejected. If it reports errors, correct them and call again. The athlete sees the passing version as a card they can save or open in the editor.',
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: [
          'name',
          'weeks',
          'focus_muscles',
          'days',
          'rationale',
          'revise_active_block',
        ],
        properties: {
          name: { type: 'string', description: 'Block name, at most 4 words.' },
          weeks: {
            type: 'integer',
            description: 'Total length including the final deload week: 4, 5 or 6.',
          },
          focus_muscles: {
            type: 'array',
            description:
              'Up to 3 muscles that gain volume across the block. Empty when nothing is prioritised.',
            items: { type: 'string', enum: FOCUS_MUSCLES },
          },
          days: {
            type: 'array',
            description:
              'Sessions in weekly order, up to 7: 2 to 6 strength days plus any cardio days. Two sessions may share a weekday (a run in the morning, lifting at night); list them in the order they happen.',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['label', 'weekday', 'kind', 'exercises', 'cardio'],
              properties: {
                label: {
                  type: 'string',
                  description: 'Day name, for example "Upper A" or "Tempo run".',
                },
                weekday: {
                  type: 'string',
                  enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'any'],
                  description:
                    'Fixed weekday when the athlete gave a schedule, otherwise "any". Give fixed weekdays whenever the block has cardio days, so hard cardio and leg days can be kept apart.',
                },
                kind: {
                  type: 'string',
                  enum: ['strength', 'cardio'],
                },
                exercises: {
                  type: 'array',
                  description: 'Strength days only. Empty list for a cardio day.',
                  items: EXERCISE_ROW,
                },
                cardio: {
                  description: 'Cardio days only: the session. null for a strength day.',
                  anyOf: [{ type: 'null' }, CARDIO_SPEC],
                },
              },
            },
          },
          rationale: {
            type: 'string',
            description:
              'Two sentences at most: the split, and why volume starts where it does. For a revision, what changed and why.',
          },
          revise_active_block: {
            type: 'boolean',
            description:
              'True to change the block that is running (state.block) in place, keeping its start date and logged weeks. False for a new block, which replaces the running one when saved.',
          },
        },
      },
    },
    {
      name: 'offer_choices',
      description:
        'Show tappable replies under your message. Call it whenever you ask the athlete a question that has a few likely answers (days per week, session length, equipment, yes or no). Write the question in your message first; they can always type something else instead.',
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['options'],
        properties: {
          options: {
            type: 'array',
            description: '2 to 5 short answers, at most 4 words each.',
            items: { type: 'string' },
          },
        },
      },
    },
    {
      name: 'log_checkin',
      description:
        "Record today's check-in from what the athlete said about how they feel. Call it when they describe sleep, energy, soreness, stress or overall readiness in words. Set only the scales they actually spoke to.",
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['sleep', 'energy', 'soreness', 'stress', 'prs'],
        properties: {
          sleep: {
            type: 'integer',
            description: 'Sleep quality 1 (terrible) to 5 (great). 0 when not mentioned.',
          },
          energy: {
            type: 'integer',
            description: 'Energy 1 (flat) to 5 (high). 0 when not mentioned.',
          },
          soreness: {
            type: 'integer',
            description:
              'Soreness, higher is better: 1 (very sore) to 5 (fresh). 0 when not mentioned.',
          },
          stress: {
            type: 'integer',
            description:
              'Stress, higher is better: 1 (very stressed) to 5 (calm). 0 when not mentioned.',
          },
          prs: {
            type: 'integer',
            description:
              'Perceived Recovery Status 0 (not recovered) to 10 (fully). -1 when not mentioned.',
          },
        },
      },
    },
    {
      name: 'remember',
      description:
        'Save a durable fact about the athlete so it appears in state.notes from now on: a goal, a weekly schedule, equipment they have or lack, an injury or a movement to avoid, a standing preference. Call it when they state such a fact, not for how they feel today.',
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['category', 'note'],
        properties: {
          category: {
            type: 'string',
            enum: ['goal', 'schedule', 'equipment', 'injury', 'preference'],
          },
          note: {
            type: 'string',
            description: 'The fact in one short sentence, written in third person.',
          },
        },
      },
    },
    {
      name: 'set_focus',
      description:
        'Set the muscles to prioritise when training without a block, so they appear as state.open_training.focus from now on and come first when you compose a session. Call it when the athlete says which muscles they want to bring up. It replaces the current focus; an empty list clears it. The athlete can also edit it in settings. A block keeps its own focus_muscles.',
      input_schema: {
        type: 'object',
        additionalProperties: false,
        required: ['muscles'],
        properties: {
          muscles: {
            type: 'array',
            description: 'Up to 3 muscles, most important first. Empty to clear.',
            items: { type: 'string', enum: FOCUS_MUSCLES },
          },
        },
      },
    },
  ]
  return strict ? tools.map((t) => ({ ...t, strict: true })) : tools
}
