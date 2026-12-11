// Opening and saving single files in the browser (web build), where the
// desktop app uses its own dialogs.

/** Let the user pick one file; resolves with its name and text, or null if cancelled. */
export function pickTextFile(accept: string, maxBytes = 1 << 20): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (file.size > maxBytes) return reject(new Error(`${file.name} is too large (over ${Math.round(maxBytes / 1024)} KB).`));
      file.text().then((text) => resolve({ name: file.name, text }), reject);
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Save text as a download. */
export function downloadText(name: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
