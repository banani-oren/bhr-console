// Repair 67 (Oren 2026-12-12): ONE colour per money state, defined ONCE and used everywhere on the dashboard
// (יעד החודש bar + legend, "מה נכנס", "צריך להיכנס החודש", the month cards of "צפי לשלושה החודשים הבאים"; desktop + /m).
// *"תסמן את הצבעוניות הזו גם בחלוניות שאבין בקלות מה מסמן מה."* No stripes anywhere.
// Contrast (WCAG relative luminance, verified by scripts/r67/contrast.mjs): every bar colour is ≥ 3:1 against the bar
// track (slate-100) AND the card backgrounds (white / green-50). A lighter "light green" cannot reach 3:1 on the light
// track, so נכנס is green-800 and בפירעון green-600 (lighter than נכנס, still ≥ 3:1); amber-600 fails on the track →
// באיחור is orange-600. Text colours (amount / label) are the darker tone of the same hue (≥ 4.5:1 on white).

import type { CSSProperties } from 'react'

export type MoneyState = 'collected' | 'upcoming' | 'late' | 'missing' | 'pipeline'

export type MoneyStateStyle = {
  /** Hebrew name — the same words on the bar, the legend and the cards */
  label: string
  /** one line: what the state means (segment tooltips) */
  meaning: string
  /** bar segment + swatch fill (hex, so it is identical in every place) */
  fill: string
  /** Tailwind text class for amounts / labels that carry the state */
  text: string
}

export const MONEY_STATE: Record<MoneyState, MoneyStateStyle> = {
  collected: { label: 'נכנס', meaning: 'כבר נכנס לבנק', fill: '#166534' /* green-800 */, text: 'text-green-800' },
  upcoming: { label: 'בפירעון', meaning: 'חויב, ייפרע בהמשך החודש', fill: '#16a34a' /* green-600 */, text: 'text-green-700' },
  late: { label: 'באיחור', meaning: 'חויב, מועד הפירעון עבר', fill: '#ea580c' /* orange-600 */, text: 'text-orange-700' },
  missing: { label: 'חסר', meaning: 'טרם חויב — צריך עוד לסגור', fill: '#f43f5e' /* rose-500 */, text: 'text-rose-700' },
  // shown only as an outline (never inside a target bar): money that comes in only when a placement is filled
  pipeline: { label: 'בתהליך גיוס', meaning: 'ייכנס רק באיוש', fill: 'transparent', text: 'text-slate-600' },
}

/** The empty part of every bar: a very light neutral, distinct from חסר. */
export const BAR_TRACK = '#f1f5f9' // slate-100
/** Outline of the בתהליך גיוס swatch (dashed, neutral grey). */
export const PIPELINE_BORDER = '#94a3b8' // slate-400

/** Inline style of a swatch / bar segment of a state. */
export const stateFill = (s: MoneyState): CSSProperties =>
  s === 'pipeline' ? { background: 'transparent', border: `1px dashed ${PIPELINE_BORDER}` } : { background: MONEY_STATE[s].fill }

/** Inline style of a card's start-side accent (3px, the right edge in RTL). */
export const stateAccent = (s: MoneyState): CSSProperties =>
  s === 'pipeline'
    ? { borderInlineStartWidth: 3, borderInlineStartStyle: 'dashed', borderInlineStartColor: PIPELINE_BORDER }
    : { borderInlineStartWidth: 3, borderInlineStartStyle: 'solid', borderInlineStartColor: MONEY_STATE[s].fill }
