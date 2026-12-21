const inputElement = document.querySelector('#drawing-input');
const fileNameElement = document.querySelector('#file-name');

inputElement?.addEventListener('change', () => {
  const file = inputElement.files?.[0];
  fileNameElement.textContent = file ? file.name : 'ยังไม่ได้เลือกไฟล์';
});
