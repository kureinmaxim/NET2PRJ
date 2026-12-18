// Сохранение файлов через нативный диалог «Сохранить как…» (Edge/Chrome)
// с автоматическим откатом на <a download> в остальных браузерах.

export const FILE_TYPES = {
  project: [{ description: 'Проект NET2PRJ (.net2prj.json)', accept: { 'application/json': ['.json'] } }],
  backup: [{ description: 'Резервная копия NET2PRJ (.json)', accept: { 'application/json': ['.json'] } }],
  xlsx: [{ description: 'Книга Excel (.xlsx)', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }],
  csv: [{ description: 'Таблица CSV (.csv)', accept: { 'text/csv': ['.csv'] } }],
  png: [{ description: 'Изображение PNG (.png)', accept: { 'image/png': ['.png'] } }],
  zip: [{ description: 'Архив ZIP (.zip)', accept: { 'application/zip': ['.zip'] } }],
};

export const cleanFileName = (name) =>
  String(name || 'net2prj').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim() || 'net2prj';

function fallbackDownload(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/**
 * Открывает системное окно «Сохранить как…» (папка, имя, формат),
 * затем получает/создаёт Blob и записывает его в выбранный файл.
 * При отмене пользователем возвращает false без ошибки.
 */
export async function saveFile(suggestedName, makeBlob, types) {
  const name = cleanFileName(suggestedName);
  const resolveBlob = async () => (typeof makeBlob === 'function' ? await makeBlob() : makeBlob);
  if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
    let handle = null;
    try {
      handle = await window.showSaveFilePicker({ suggestedName: name, types });
    } catch (e) {
      if (e?.name === 'AbortError') return false;
      handle = null;
    }
    if (handle) {
      const blob = await resolveBlob();
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (e) {
        await writable.abort().catch(() => {});
        throw e;
      }
      return true;
    }
  }
  fallbackDownload(await resolveBlob(), name);
  return true;
}
