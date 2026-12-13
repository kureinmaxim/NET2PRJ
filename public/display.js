// Настройки вида остаются на устройстве. Сервер проекта их не получает.
export function fontPercent(value) {
  return Number.isInteger(value) && value >= 85 && value <= 140 && value % 5 === 0 ? value : 100;
}

export function applyFont(value) {
  document.documentElement.style.setProperty('--font-scale', String(fontPercent(value) / 100));
}

// В режиме --app Chromium обычно восстанавливает окно сам. Если размеры
// потеряны, повторяем последнюю геометрию только на том же рабочем столе.
export function windowSize(win) {
  const {outerWidth:width, outerHeight:height, screen} = win;
  const {availWidth:w, availHeight:h} = screen;
  if (![width,height,w,h].every(Number.isInteger) || width<360 || height<240 ||
      width>w+32 || height>h+32 || (width>=w-8 && height>=h-8)) return null;
  return {width,height,w,h};
}

export function restoreWindow(win, store) {
  if (win.location.hash !== '#net2prj-window' || win.top !== win) return;
  const key = 'windowSize';
  const last = store.get(key, null);
  const now = windowSize(win);
  if (last && now && last.w===now.w && last.h===now.h &&
      windowSize({outerWidth:last.width,outerHeight:last.height,screen:win.screen}) &&
      (now.width!==last.width || now.height!==last.height)) {
    try { win.resizeTo(last.width,last.height); } catch { /* геометрией управляет браузер */ }
  }
  let timer;
  function save() {
    clearTimeout(timer);
    const size = windowSize(win);
    if (size && !win.document.fullscreenElement) {
      try { store.set(key,size); } catch { /* хранилище недоступно */ }
    }
  }
  win.addEventListener('resize',()=>{
    clearTimeout(timer);
    timer=setTimeout(save,300);
  });
  win.addEventListener('pagehide',save);
}
