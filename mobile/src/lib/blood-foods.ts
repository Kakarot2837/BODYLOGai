import type { BloodNutritionRecommendation } from '@/lib/api';
import type { BloodMarker, DietPref } from '@/types/database';

type MarkerInput = Pick<
  BloodMarker,
  'marker_key' | 'display_name' | 'value' | 'unit' | 'status'
>;

const KEY_ALIASES: Record<string, string> = {
  hb: 'hemoglobin',
  hgb: 'hemoglobin',
  haemoglobin: 'hemoglobin',
  rbc: 'rbc_count',
  red_blood_cell_count: 'rbc_count',
  total_rbc: 'rbc_count',
  haematocrit: 'hematocrit',
  hct: 'hematocrit',
  pcv: 'hematocrit',
  packed_cell_volume: 'hematocrit',
  vit_d: 'vitamin_d',
  vitamin_d3: 'vitamin_d',
  '25_oh_vitamin_d': 'vitamin_d',
  vit_b12: 'vitamin_b12',
  vitamin_b_12: 'vitamin_b12',
  b12: 'vitamin_b12',
  serum_iron: 'iron',
  serum_ferritin: 'ferritin',
  fbs: 'fasting_glucose',
  fasting_blood_sugar: 'fasting_glucose',
  glucose_fasting: 'fasting_glucose',
  a1c: 'hba1c',
  hb_a1c: 'hba1c',
  cholesterol_total: 'total_cholesterol',
  ldl_c: 'ldl',
  ldl_cholesterol: 'ldl',
  hdl_c: 'hdl',
  hdl_cholesterol: 'hdl',
  tg: 'triglycerides',
  triglyceride: 'triglycerides',
  lymphocyte: 'lymphocytes',
  lymphocyte_count: 'lymphocytes',
  absolute_lymphocyte_count: 'lymphocytes',
  monocyte: 'monocytes',
  monocyte_count: 'monocytes',
  absolute_monocyte_count: 'monocytes',
  wbc: 'wbc_count',
  total_leukocyte_count: 'wbc_count',
  total_leucocyte_count: 'wbc_count',
  tlc: 'wbc_count',
  neutrophil: 'neutrophils',
  neutrophil_count: 'neutrophils',
  polymorphs: 'neutrophils',
  platelet: 'platelet_count',
  platelets: 'platelet_count',
  plt: 'platelet_count',
};

function canonicalizeKey(rawKey: string, displayName: string): string {
  const norm = (raw: string) =>
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  const k = norm(rawKey);
  if (KEY_ALIASES[k]) return KEY_ALIASES[k];
  const d = norm(displayName);
  if (KEY_ALIASES[d]) return KEY_ALIASES[d];
  return k || d;
}

function triggerLabel(m: MarkerInput): string {
  const statusLabel = m.status.charAt(0).toUpperCase() + m.status.slice(1);
  return `${m.display_name} (${statusLabel})`;
}

export function buildNutritionRecommendations(
  markers: MarkerInput[],
  dietPref: DietPref
): BloodNutritionRecommendation[] {
  const recs: BloodNutritionRecommendation[] = [];
  const normalized = markers.map((m) => ({
    ...m,
    canonKey: canonicalizeKey(m.marker_key, m.display_name),
  }));
  const nonNormal = normalized.filter((m) => m.status !== 'normal');

  // 1. Hemoglobin / RBC / Hematocrit / Iron / Ferritin (low)
  const ironRbc = nonNormal.filter(
    (m) =>
      ['hemoglobin', 'rbc_count', 'hematocrit', 'iron', 'ferritin'].includes(
        m.canonKey
      ) && m.status === 'low'
  );
  if (ironRbc.length > 0) {
    recs.push({
      category: 'targeted_nutrient',
      triggered_by: ironRbc.map(triggerLabel),
      title: 'Iron & Red Blood Cell Support',
      why_it_matters:
        'Dietary iron paired with Vitamin C supports normal hemoglobin and red blood cell synthesis alongside clinical follow-up. Supportive nutrition only — never replaces medical care.',
      indian_foods:
        dietPref === 'non_veg'
          ? [
              'Whole eggs & lean chicken/fish',
              'Palak (spinach) & methi sabzi',
              'Roasted chana, rajma & kala chana',
              'Beetroot & pomegranate',
              'Dates (khajoor) & black raisins',
              'Amla / lemon juice (Vitamin C pairing)',
            ]
          : [
              'Palak (spinach) & methi sabzi',
              'Roasted chana, rajma & kala chana',
              'Beetroot & pomegranate',
              'Dates (khajoor) & black raisins',
              'Sprouted moong & sesame (til)',
              'Amla / lemon juice (Vitamin C pairing)',
            ],
      avoid_or_watch: [
        'Avoid tea or coffee within 60 minutes of iron-rich meals',
        'Do not self-dose high-strength iron pills before confirming iron/ferritin with your doctor',
      ],
    });
  }

  // 2. MCHC / MCV / MCH (high/low/borderline)
  const rbcIndices = nonNormal.filter((m) =>
    ['mchc', 'mcv', 'mch'].includes(m.canonKey)
  );
  if (rbcIndices.length > 0) {
    recs.push({
      category: 'supportive_recovery',
      triggered_by: rbcIndices.map(triggerLabel),
      title: 'Supportive only — review RBC indices with a doctor',
      why_it_matters:
        'Red blood cell indices (MCHC, MCV, MCH) reflect cell size, hydration, and B12/folate/iron balance, and require physician interpretation. Supportive hydration and B12/folate foods only.',
      indian_foods:
        dietPref === 'non_veg'
          ? [
              'Whole eggs & grilled fish (B12)',
              'Curd / dahi & paneer',
              'Moong dal & masoor dal (folate)',
              'Palak & green leafy sabzi',
              '2.5–3.5L daily water / chaas',
            ]
          : [
              'Curd / dahi & buttermilk (chaas)',
              'Paneer & toned milk',
              'Moong dal & masoor dal (folate)',
              'Palak & green leafy sabzi',
              'Soaked chana & sprouts',
            ],
      avoid_or_watch: [
        'Maintain steady daily hydration, especially before repeat blood tests',
        'Ask your doctor whether Vitamin B12, folate, or iron studies are warranted',
      ],
    });
  }

  // 3. Vitamin B12 (low/borderline)
  const b12 = nonNormal.filter(
    (m) =>
      m.canonKey === 'vitamin_b12' &&
      (m.status === 'low' || m.status === 'borderline')
  );
  if (b12.length > 0) {
    recs.push({
      category: 'targeted_nutrient',
      triggered_by: b12.map(triggerLabel),
      title: 'Vitamin B12 Nutrition Support',
      why_it_matters:
        'Vitamin B12 supports nerve health and red blood cell formation. Indian staples help maintain daily intake, though low levels often need doctor-guided supplementation.',
      indian_foods:
        dietPref === 'non_veg'
          ? [
              'Boiled whole eggs (2/day)',
              'Grilled fish (rohu/mackerel) & chicken',
              'Curd / dahi & paneer',
              'Toned milk & buttermilk',
            ]
          : [
              'Curd / dahi (1–2 bowls daily)',
              'Paneer & toned milk',
              'Buttermilk (chaas)',
              'B12-fortified oats or cereal',
              'Fermented idli/dosa batter',
            ],
      avoid_or_watch: [
        'Ask your doctor about targeted B12 supplementation and an 8–12 week re-test',
        'Avoid skipping dairy or fortified foods on vegetarian diets',
      ],
    });
  }

  // 4. Vitamin D (low/borderline)
  const vitD = nonNormal.filter(
    (m) =>
      m.canonKey === 'vitamin_d' &&
      (m.status === 'low' || m.status === 'borderline')
  );
  if (vitD.length > 0) {
    recs.push({
      category: 'targeted_nutrient',
      triggered_by: vitD.map(triggerLabel),
      title: 'Vitamin D Support',
      why_it_matters:
        'Vitamin D supports calcium absorption, bone strength, and recovery. Morning sunlight and fortified foods assist baseline intake alongside clinical dosing advice.',
      indian_foods:
        dietPref === 'non_veg'
          ? [
              '15–20 min morning sunlight exposure',
              'Whole egg yolks & fatty fish (mackerel/sardines)',
              'Fortified toned milk & curd',
              'Sun-exposed mushrooms & ragi',
            ]
          : [
              '15–20 min morning sunlight exposure',
              'Fortified toned milk & curd',
              'Sun-exposed mushrooms',
              'Sesame (til) & ragi staples',
            ],
      avoid_or_watch: [
        'Confirm an appropriate Vitamin D3 dosage with your doctor',
        'Avoid megadosing fat-soluble D3 without clinical monitoring',
      ],
    });
  }

  // 5. Fasting Glucose / HbA1c (high/borderline)
  const glucose = nonNormal.filter(
    (m) =>
      ['fasting_glucose', 'hba1c'].includes(m.canonKey) &&
      (m.status === 'high' || m.status === 'borderline')
  );
  if (glucose.length > 0) {
    recs.push({
      category: 'targeted_nutrient',
      triggered_by: glucose.map(triggerLabel),
      title: 'Glycemic & High-Fibre Meal Support',
      why_it_matters:
        'Combining high-fibre vegetables, protein, and whole pulses slows post-meal glucose spikes. Supportive nutrition only — review glucose trends with your clinician.',
      indian_foods: [
        'Whole moong & steamed sprouts',
        'Methi leaves & besan chilla',
        'Rolled oats & broken wheat daliya',
        'Kachumber salad before roti/rice',
        dietPref === 'non_veg' ? 'Boiled eggs & grilled chicken' : 'Paneer & soya chunks',
      ],
      avoid_or_watch: [
        'Cut liquid sugar, packaged juices, and refined maida snacks',
        'Take a 10–15 minute walk after main meals',
      ],
    });
  }

  // 6. Lipids (LDL / Triglycerides / Total Cholesterol high or borderline, or HDL low)
  const lipids = nonNormal.filter(
    (m) =>
      (['total_cholesterol', 'ldl', 'triglycerides'].includes(m.canonKey) &&
        (m.status === 'high' || m.status === 'borderline')) ||
      (m.canonKey === 'hdl' && m.status === 'low')
  );
  if (lipids.length > 0) {
    recs.push({
      category: 'targeted_nutrient',
      triggered_by: lipids.map(triggerLabel),
      title: 'Lipid & Soluble-Fibre Support',
      why_it_matters:
        'Soluble fibre and unsaturated fats support healthier lipid balance alongside regular cardio. Always review cardiovascular risk markers with your doctor.',
      indian_foods: [
        'Rolled oats & broken wheat daliya (soluble fibre)',
        'Ground flaxseeds (alsi) & walnuts',
        'Soaked almonds (10–15g)',
        'Rajma, chole & whole dal',
        dietPref === 'non_veg' ? 'Grilled fatty fish (omega-3)' : 'Guava & apples',
      ],
      avoid_or_watch: [
        'Cut deep-fried snacks, bakery trans fats, and excess ghee/butter',
        'Limit refined sugar and large white-rice portions if triglycerides are high',
      ],
    });
  }

  // 7. CBC / Immune Supportive Rules (Lymphocytes, Monocytes, WBC, Neutrophils, Platelets)
  const immune = nonNormal.filter((m) =>
    ['lymphocytes', 'monocytes', 'wbc_count', 'neutrophils', 'platelet_count'].includes(
      m.canonKey
    )
  );
  if (immune.length > 0) {
    recs.push({
      category: 'supportive_recovery',
      triggered_by: immune.map(triggerLabel),
      title: 'General Immune & Recovery Nutrition',
      why_it_matters:
        'Adequate protein, zinc, Vitamin C, folate, and hydration support normal cellular turnover. Heavy training, stress, or recent viral illness can shift WBC counts—always confirm with a doctor.',
      indian_foods:
        dietPref === 'non_veg'
          ? [
              'Boiled eggs & grilled chicken (protein + zinc)',
              'Curd / dahi & dal',
              'Pumpkin seeds, peanuts & roasted chana (zinc)',
              'Amla, guava, lemon & bell peppers (Vitamin C)',
              'Palak & moong dal (folate)',
              '2.5–3.5L water / buttermilk',
            ]
          : [
              'Dal, paneer, soya chunks & curd (daily protein)',
              'Pumpkin seeds, peanuts & roasted chana (zinc)',
              'Amla, guava, lemon & bell peppers (Vitamin C)',
              'Palak & moong dal (folate)',
              '2.5–3.5L water / buttermilk',
            ],
      avoid_or_watch: [
        'Avoid skipping meals or extreme crash deficits while immune markers are low',
        'Prioritize 7–9h sleep & consider lighter training until reviewed by a doctor',
      ],
    });
  }

  // 8. All-Normal OR Generic Supportive Fallback
  if (recs.length === 0) {
    const isAllNormal = nonNormal.length === 0;
    const foods =
      dietPref === 'non_veg'
        ? [
            'Whole eggs, chicken/fish & curd (dahi)',
            'Dal, rajma & palak/seasonal sabzi',
            'Amla, lemon or seasonal fruit',
            '2.5–3L daily hydration',
          ]
        : [
            'Paneer, soya chunks, dal & curd (dahi)',
            'Palak, seasonal sabzi & amla/lemon',
            'Whole wheat roti, oats & millets',
            '2.5–3L daily hydration',
          ];

    if (isAllNormal) {
      recs.push({
        category: 'maintenance',
        triggered_by: [
          markers.length > 0 ? 'All Extracted Markers (Normal)' : 'General Wellness',
        ],
        title: 'Maintenance Blood Health Nutrition',
        why_it_matters:
          'All extracted markers fall within reference bounds. Keep steady daily protein, iron + Vitamin C pairing, micronutrient variety, and hydration.',
        indian_foods: foods,
        avoid_or_watch: [
          'Avoid prolonged crash dieting or chronic under-hydration',
          'Repeat routine preventive bloodwork every 6–12 months',
        ],
      });
    } else {
      recs.push({
        category: 'supportive_recovery',
        triggered_by: nonNormal.slice(0, 4).map(triggerLabel),
        title: 'Supportive Recovery & Hydration Nutrition',
        why_it_matters:
          'Balanced protein, micronutrient-dense whole foods, and hydration support overall recovery while you review these flagged markers with your doctor.',
        indian_foods: foods,
        avoid_or_watch: [
          'Avoid crash dieting or skipping hydration around workouts',
          'Share this lab panel directly with your physician for targeted guidance',
        ],
      });
    }
  }

  return recs;
}

export function getLabFocusForDiet(
  markers: MarkerInput[],
  dietPref: DietPref
): { summary: string | null; priorities: string[] } {
  const nonNormal = markers.filter((m) => m.status !== 'normal');
  if (nonNormal.length === 0) {
    return { summary: null, priorities: [] };
  }
  const recs = buildNutritionRecommendations(markers, dietPref).filter(
    (r) => r.category !== 'maintenance'
  );
  if (recs.length === 0) {
    return { summary: null, priorities: [] };
  }
  const summary = recs.map((r) => r.title).slice(0, 2).join(' · ');
  const priorities = recs.map(
    (r) => `${r.title}: ${r.indian_foods.slice(0, 3).join(', ')}`
  );
  return { summary, priorities };
}
