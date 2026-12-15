import { DEFAULTS } from './settings';
import { all, get, put, putMany } from './store';

/**
 * Seeds use deterministic ids, so two devices seeding at the same time merge
 * into one set instead of duplicating.
 */
export function seedEssentials() {
  if (!all('moneyCategories').length) {
    putMany('moneyCategories', [
      'Groceries', 'Rent', 'Transport', 'Bills & subscriptions', 'Loans & credit cards', 'Fun & entertainment', 'Clothes', 'Health',
    ].map((name, i) => ({ id: `seed_cat_${i}`, name, slot: i, order: i, budget: 0 })).concat([{ id: 'seed_cat_other', name: 'Other', slot: 99, order: 99, budget: 0 }]));
  }
  if (!all('workoutTypes').length) {
    putMany('workoutTypes', ['Yoga', 'Strength', 'Run', 'Walk', 'Pilates', 'Cycling'].map((name, i) => ({ id: `seed_wt_${i}`, name, order: i, defaultMinutes: [30, 45, 30, 40, 45, 45][i] })));
  }
  if (!all('selfcareDays').length) {
    const names = ['Recovery', 'Exfoliate night', 'Recovery · wash day', 'Hydrate night', 'Recovery', 'Retinol night', 'Recovery · wash day'];
    putMany('selfcareDays', names.map((name, i) => ({ id: String(i), name })));
  }
  for (const id of ['profile', 'notifications', 'fitness'] as const) if (!get('settings', id)) put('settings', { ...DEFAULTS[id], id });
}

export function seedExample() {
  seedEssentials();
  const weekdays = [1, 2, 3, 4, 5];
  const schedule: Array<[string, string, string?, number[]?]> = [
    ['06:00', 'Wake, lamp on, wash face, brush teeth'],
    ['06:10', 'Pranayama (5 min) + yoga (25–30 min)', 'By the lamp'],
    ['06:45', 'Skincare & get ready'],
    ['07:30', 'Leave for work', 'Lunch: overnight oats + protein', weekdays],
    ['17:30', 'Home, change, start cooking', 'Cook fresh', weekdays],
    ['18:30', 'Dinner'],
    ['19:00', 'Clean-up & dishes'],
    ['19:45', 'Free time or drawing'],
    ['20:45', 'Skincare & hair routine'],
    ['21:00', 'Phone away · meditation'],
    ['21:30', 'Journaling, then reading in bed'],
    ['22:00', 'Lights out'],
  ];
  putMany('schedule', schedule.map(([time, title, note, days], i) => ({ id: `seed_sch_${i}`, time, title, note: note ?? '', days: days ?? [0, 1, 2, 3, 4, 5, 6], order: i })));
  putMany('trackers', [
    ['Magnesium', 'With dinner'], ['Vitamin D', 'With breakfast'], ['B12', ''], ['Read 20 pages', ''],
  ].map(([name, note], i) => ({ id: `seed_tr_${i}`, name, note, order: i })));
  putMany('habits', ['Up at 6:00', 'Daylight, 20 min', 'Skincare', 'No nap after 3 pm', 'Phone away by 9 pm', 'In bed by 10 pm', 'Move 30 min']
    .map((name, i) => ({ id: `seed_hb_${i}`, name, order: i, target: 7 })));
  seedSelfcareSteps();
  putMany('rules', [
    'The phone sleeps outside the bedroom.',
    'Water before coffee.',
    'If it takes under two minutes, do it now.',
    'Done is better than perfect.',
    'Move a little every day: a walk counts.',
  ].map((text, i) => ({ id: `seed_rule_${i}`, text, order: i, pinned: i < 2 })));
  put('pages', {
    id: 'seed_page_welcome',
    title: 'Welcome to Cairn',
    html: '<h2>Start here</h2><p>Everything you write is saved on this device first, then synced.</p><ul><li>Press <b>Ctrl/⌘ K</b> to jump anywhere or quick-add.</li><li>Use <b>Pencil</b> and <b>Marker</b> above to draw on a page.</li><li>Tap the mic to dictate.</li></ul>',
  });
}

export function markOnboarded(choice: 'example' | 'empty') {
  put('settings', { id: 'onboarding', done: true, choice });
}

/** Example skin & hair routine (also used by “Reset routine”). */
export function seedSelfcareSteps() {
  type Step = [string, string, string, number[]?, string?];
  const steps: Step[] = [
    ['morning', 'Water rinse', 'Lukewarm water'],
    ['morning', 'Vitamin C serum', '3 drops'],
    ['morning', 'Soothing toner', 'Centella'],
    ['morning', 'Eye cream', ''],
    ['morning', 'Moisturiser', 'Light gel'],
    ['morning', 'Sunscreen SPF 50', 'Two-finger rule'],
    ['night', 'Gentle cleanser', 'Double cleanse if SPF'],
    ['night', 'Retinol', '2–3 drops, dry skin', [5], 'Retinol'],
    ['night', 'Exfoliating toner', 'AHA/BHA', [1], 'Exfoliate'],
    ['night', 'Eye cream', ''],
    ['night', 'Night cream', ''],
    ['hair', 'Scalp serum', 'On dry scalp, thinning areas'],
    ['hair', 'Scalp massage', '4–5 min, gentle'],
    ['hair', 'Silk bonnet', ''],
    ['hair', 'Wash & condition', '', [2, 6], 'Wash day'],
  ];
  putMany('selfcareSteps', steps.map(([section, title, note, days, tag], i) => ({ id: `seed_st_${i}`, section, title, note, days: days ?? [0, 1, 2, 3, 4, 5, 6], tag: tag ?? '', order: i })));
}
