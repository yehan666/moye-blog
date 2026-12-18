'use strict';

(function () {
  const input = document.querySelector('[data-comment-input]');
  if (input) {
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
  }

  const deleteForm = document.querySelector('[data-delete-account-form]');
  if (deleteForm) {
    deleteForm.addEventListener('submit', (event) => {
      const passwordInput = deleteForm.querySelector('[data-delete-password]');
      if (!passwordInput || passwordInput.value) return;

      const password = window.prompt('请输入登录密码以永久注销账号：');
      if (password === null || password === '') {
        event.preventDefault();
        return;
      }
      passwordInput.value = password;
    });
  }

  const avatarForm = document.querySelector('[data-avatar-form]');
  if (avatarForm) {
    const fileInput = avatarForm.querySelector('[data-avatar-file]');
    const avatarValue = avatarForm.querySelector('[data-avatar-value]');

    if (fileInput && avatarValue) {
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;

        if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
          window.alert('请选择 PNG、JPG、GIF 或 WebP 图片。');
          fileInput.value = '';
          return;
        }
        if (file.size > 2 * 1024 * 1024) {
          window.alert('头像不能超过 2MB。');
          fileInput.value = '';
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          avatarValue.value = String(reader.result || '');
          if (!avatarValue.value) return;
          if (typeof avatarForm.requestSubmit === 'function') {
            avatarForm.requestSubmit();
          } else {
            avatarForm.submit();
          }
        };
        reader.readAsDataURL(file);
      });
    }
  }

  document.addEventListener('click', (event) => {
    const closeButton = event.target.closest('[data-notice-close]');
    if (!closeButton) return;
    const notice = closeButton.closest('.notice');
    if (notice) notice.remove();
  });
})();
