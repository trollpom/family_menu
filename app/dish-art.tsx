import { CookingPot, Soup, Utensils } from 'lucide-react';

const photos: Record<string, string> = {
  'r-shakshuka': '1-0', 'r-soup': '1-1', 'r-pasta': '1-2',
  'r-salad': '1-3', 'r-chicken': '1-4', 'r-oats': '1-5',
  'b-oats': '1-5', 'b-avocado': '1-6', 'b-omelet': '1-7', 'b-banana': '1-8',
  'b-buckwheat': '3-0', 'b-millet': '3-1', 'b-yogurt': '3-2', 'b-cottage': '3-3',
  'b-tofu': '2-7', 'l-lentils': '2-0', 'l-chicken': '2-1', 'l-cabbage': '2-2',
  'l-turkey': '2-3', 'l-rice': '2-4', 'l-buckwheat': '3-4',
  'l-beans': '3-5', 'l-pumpkin': '1-1', 'l-pasta': '1-2',
  'd-beans': '2-5', 'd-fish': '2-6', 'd-tofu': '2-7', 'd-chickpeas': '2-8',
  'd-turkey': '3-6', 'd-broccoli': '3-7', 'd-pasta': '3-8', 'd-chicken': '1-4',
  'd-buckwheat': '3-4', 'd-lentils': '2-0',
};

// For personal recipes, show an illustration when there is no matching food photo.
function illustrationFor(name: string) {
  const matchers: [RegExp, string][] = [
    [/шакшук/i, '1-0'], [/тыкв.*суп|суп.*тыкв/i, '1-1'],
    [/паст.*томат|спагетти.*томат/i, '1-2'], [/греческ.*салат/i, '1-3'],
    [/куриц.*(карто|овощ)|курин.*(карто|овощ)/i, '1-4'],
    [/овсян.*банан/i, '1-5'], [/тост.*авокад/i, '1-6'], [/омлет.*(помидор|томат)/i, '1-7'],
    [/чечевичн.*суп|суп.*чечевиц/i, '2-0'], [/курин.*суп|суп.*кури/i, '2-1'],
    [/щи с|капустн.*суп/i, '2-2'], [/индейк.*греч|греч.*индейк/i, '2-3'],
    [/рис.*(яйц|овощ)/i, '2-4'], [/фасол.*капуст|капуст.*фасол/i, '2-5'],
    [/(рыб|треск|минтай).*(овощ|карто|брокколи)/i, '2-6'], [/тофу.*овощ/i, '2-7'],
    [/нут.*овощ|овощ.*нут/i, '2-8'], [/каш.*яблок/i, '3-0'], [/пш[её]н.*тыкв/i, '3-1'],
    [/йогурт.*яблок/i, '3-2'], [/творог.*банан/i, '3-3'], [/греч.*овощ/i, '3-4'],
    [/фасолев.*суп|суп.*фасол/i, '3-5'], [/индейк.*кабач/i, '3-6'],
    [/карто.*брокколи/i, '3-7'], [/(макарон|паст).*овощ/i, '3-8'],
  ];
  return matchers.find(([pattern]) => pattern.test(name))?.[1];
}

export function DishArt({recipe}: {recipe: {id: string; name: string}}) {
  const photo = photos[recipe.id] ?? illustrationFor(recipe.name);
  if (photo) return <img className="dish-photo" src={'/kitchen/plate-' + photo + '.webp'} loading="lazy" alt="" />;
  const Icon = /суп|каш|борщ/i.test(recipe.name) ? Soup : /запек|рагу/i.test(recipe.name) ? CookingPot : Utensils;
  return <span aria-hidden="true" className={'dish-sketch tone-' + recipe.name.length % 3}><Icon strokeWidth={1.3} /></span>;
}
