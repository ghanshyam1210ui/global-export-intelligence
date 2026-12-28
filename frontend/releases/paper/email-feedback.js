// Keep the browser's email validation. Explain what to fix without guessing an address.
function emailField(target) {
  return target instanceof HTMLInputElement && target.matches('.sign-card input[type="email"]');
}

document.addEventListener('invalid', (event) => {
  const field = event.target;
  if (!emailField(field) || !field.validity.typeMismatch) return;
  field.setCustomValidity(field.value.includes('@')
    ? 'Enter a complete email address, for example name@example.com.'
    : 'Add @ between your email name and domain, for example name@example.com.');
}, true);

for (const event of ['input', 'change']) {
  document.addEventListener(event, ({ target }) => {
    if (emailField(target)) target.setCustomValidity('');
  }, true);
}
