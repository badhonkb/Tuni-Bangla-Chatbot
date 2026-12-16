try {
  document.documentElement.dataset.theme = localStorage.getItem('tuni.theme') === 'night' ? 'night' : 'day';
} catch {
  document.documentElement.dataset.theme = 'day';
}
