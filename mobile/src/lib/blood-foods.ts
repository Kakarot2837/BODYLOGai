import type { BloodMarker, DietPref } from '@/types/database';

export interface LocalFoodSuggestion {
  key: string;
  title: string;
  foods: string[];
  note: string;
}

export function getIndianFoodSuggestionsForMarkers(
  markers: Pick<BloodMarker, 'marker_key' | 'display_name' | 'value' | 'unit' | 'status'>[],
  dietPref: DietPref
): LocalFoodSuggestion[] {
  const out: LocalFoodSuggestion[] = [];
  const seen = new Set<string>();

  for (const m of markers) {
    if (m.status === 'normal' || seen.has(m.marker_key)) continue;

    if ((m.marker_key === 'hemoglobin' || m.marker_key === 'iron' || m.marker_key === 'ferritin') && m.status === 'low') {
      seen.add(m.marker_key);
      const foods = [
        'Palak & methi sabzi',
        'Roasted chana, rajma & kala chana',
        'Dates & black raisins + lemon/amla (Vitamin C)',
      ];
      if (dietPref === 'non_veg') foods.unshift('Whole eggs & lean meat/fish');
      out.push({
        key: m.marker_key,
        title: `Low ${m.display_name} (${m.value} ${m.unit})`,
        foods,
        note: 'Pair iron with Vitamin C and keep tea/coffee 1h away from meals.',
      });
    } else if (m.marker_key === 'vitamin_b12' && m.status === 'low') {
      seen.add('vitamin_b12');
      const foods =
        dietPref === 'veg'
          ? ['Curd / dahi & buttermilk', 'Paneer & toned milk', 'B12-fortified cereals/yeast']
          : ['Boiled eggs (2/day)', 'Grilled fish & chicken', 'Curd / dahi & paneer'];
      out.push({
        key: 'vitamin_b12',
        title: `Low Vitamin B12 (${m.value} ${m.unit})`,
        foods,
        note: 'Ask your doctor if targeted B12 supplementation is appropriate.',
      });
    } else if (m.marker_key === 'vitamin_d' && (m.status === 'low' || m.status === 'borderline')) {
      seen.add('vitamin_d');
      const foods = ['15-20 min midday sunlight', 'Fortified milk & curd'];
      if (dietPref === 'non_veg') foods.push('Whole egg yolks & fatty fish');
      out.push({
        key: 'vitamin_d',
        title: `${m.status === 'low' ? 'Low' : 'Borderline'} Vitamin D (${m.value} ${m.unit})`,
        foods,
        note: 'Discuss Vitamin D3 dosing with your doctor for reliable correction.',
      });
    } else if ((m.marker_key === 'fasting_glucose' || m.marker_key === 'hba1c') && (m.status === 'high' || m.status === 'borderline')) {
      seen.add(m.marker_key);
      out.push({
        key: m.marker_key,
        title: `Elevated ${m.display_name} (${m.value} ${m.unit})`,
        foods: ['Moong/besan chilla & sprouts', 'Whole wheat roti / jowar bhakri + salad first', '25-35g daily fibre'],
        note: 'Eat protein/salad before carbs and walk 10-15 min after meals.',
      });
    } else if (
      ((m.marker_key === 'total_cholesterol' || m.marker_key === 'ldl' || m.marker_key === 'triglycerides') &&
        (m.status === 'high' || m.status === 'borderline')) ||
      (m.marker_key === 'hdl' && m.status === 'low')
    ) {
      seen.add(m.marker_key);
      const foods = ['Rolled oats & dalia (soluble fibre)', 'Soaked almonds & walnuts', 'Guava, apple & rajma'];
      if (dietPref === 'non_veg') foods.push('Grilled fish (omega-3)');
      out.push({
        key: m.marker_key,
        title: `${m.status.toUpperCase()} ${m.display_name} (${m.value} ${m.unit})`,
        foods,
        note: 'Reduce fried snacks, trans fats, and excess ghee/butter.',
      });
    } else if (m.marker_key === 'tsh') {
      seen.add('tsh');
      out.push({
        key: 'tsh',
        title: `${m.status.toUpperCase()} TSH (${m.value} ${m.unit})`,
        foods: ['Iodized salt in home cooking', 'Whole grains, nuts & dal'],
        note: 'Ask your physician whether Free T3/T4 follow-up is needed.',
      });
    }
  }

  return out;
}
