// Linear SVM scoring for the same two TF-IDF branches trained on Kaggle.
export async function loadIntentModel() {
  try {
    const response = await fetch(new URL('./assets/tuni-intent-model.json', import.meta.url));
    if (!response.ok) return null;
    const model = await response.json();
    return model.format === 1 ? model : null;
  } catch {
    return null;
  }
}

export function normalizeIntentText(value, casefold) {
  return Array.from(value.normalize('NFC'), character =>
    casefold[character] ?? character.toLowerCase()).join('')
    .replace(/[\u200b\u200c\u200d\ufeff]/gu, '')
    .replace(/[।.!?؟,;:‘’“”"']+/gu, ' ')
    .replace(/[\p{White_Space}\u001c-\u001f]+/gu, ' ')
    .trim();
}

function* characterGrams(words, [shortest, longest]) {
  for (const word of words) {
    const padded = Array.from(' ' + word + ' ');
    for (let size = shortest; size <= longest; size++) {
      const windows = Math.max(1, padded.length - size + 1);
      for (let start = 0; start < windows; start++) {
        yield padded.slice(start, start + size).join('');
      }
      if (windows === 1) break;
    }
  }
}

function* wordGrams(words, [shortest, longest]) {
  for (let size = shortest; size <= Math.min(longest, words.length); size++) {
    for (let start = 0; start <= words.length - size; start++) {
      yield words.slice(start, start + size).join(' ');
    }
  }
}

function addBranchScores(scores, branch, grams) {
  const counts = new Map();
  for (const gram of grams) {
    if (Object.hasOwn(branch.terms, gram)) {
      counts.set(gram, (counts.get(gram) ?? 0) + 1);
    }
  }
  let sumSquared = 0;
  const terms = [];
  for (const [gram, count] of counts) {
    const coefficients = branch.terms[gram];
    const value = (1 + Math.log(count)) * coefficients[0];
    sumSquared += value * value;
    terms.push({value, coefficients});
  }
  if (!sumSquared) return 0;
  const scale = branch.weight / Math.sqrt(sumSquared);
  for (const {value, coefficients} of terms) {
    for (let i = 0; i < scores.length; i++) {
      scores[i] += value * scale * coefficients[i + 1];
    }
  }
  return terms.length;
}

export function predictIntent(value, model) {
  if (!model) return null;
  const text = normalizeIntentText(value, model.casefold);
  if (!text) return null;

  const words = text.split(' ');
  const scores = model.intercept.slice();
  const {chars, words: wordBranch} = model.branches;
  const characterHits = addBranchScores(scores, chars, characterGrams(words, chars.ngramRange));
  const wordHits = addBranchScores(scores, wordBranch, wordGrams(words, wordBranch.ngramRange));
  if (!characterHits && !wordHits) return null;

  const ranked = scores.map((score, index) => ({score, label: model.classes[index]}))
    .sort((first, second) => second.score - first.score);
  return {label: ranked[0].label, margin: ranked[0].score - ranked[1].score, scores};
}
