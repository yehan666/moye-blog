'use strict';

(function () {
  const input = document.querySelector('[data-comment-input]');
  if (!input) return;

  const counter = document.querySelector('[data-comment-count]');
  const form = input.closest('form');

  function update() {
    if (counter) counter.textContent = String(input.value.length);
    input.style.height = 'auto';
    input.style.height = `${Math.max(input.scrollHeight, 132)}px`;
  }

  input.addEventListener('input', update);
  input.addEventListener('change', update);
  update();

  input.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (form && typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else if (form) {
        form.submit();
      }
    }
  });
})();
