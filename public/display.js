// Настройки вида остаются на устройстве. Сервер проекта их не получает.
// Масштаб графика и масштаб шрифта независимы: первый меняет размеры полос,
// строк и схем, второй — только текст.
export const FONT_MIN = 85, FONT_MAX = 140, FONT_STEP = 5;
export const CHART_MIN = 10, CHART_MAX = 300;
const CHART_STEPS = [10, 15, 20, 25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];

export function fontPercent(value) {
  return Number.isInteger(value) && value >= FONT_MIN && value <= FONT_MAX && value % FONT_STEP === 0 ? value : 100;
}

export function applyFont(value) {
  document.documentElement.style.setProperty('--font-scale', String(fontPercent(value) / 100));
}

export function chartPercent(value) {
  return Number.isInteger(value) && value >= CHART_MIN && value <= CHART_MAX ? value : 100;
}

/** Следующая ступень масштаба графика; после «Вписать» процент может быть между ступенями. */
export function stepChart(value, dir) {
  const now = chartPercent(value);
  return dir > 0 ? CHART_STEPS.find((s) => s > now) ?? CHART_MAX : CHART_STEPS.findLast((s) => s < now) ?? CHART_MIN;
}

/** Процент, при котором картинка целиком помещается в область. Крупнее 100% не растягиваем. */
export function fitPercent(...pairs) {
  const ratio = Math.min(1, ...pairs.map(([available, full]) => available / full));
  return Number.isFinite(ratio) ? Math.max(CHART_MIN, Math.floor(ratio * 100)) : 100;
}

// ---------- окно приложения ----------
// В режиме --app Chromium обычно восстанавливает окно сам. Если размеры
// потеряны или больше не помещаются на экран, поправляем их здесь.
// Все величины — в CSS-пикселях, поэтому смена DPI учитывается через screen.
const MIN_W = 360, MIN_H = 240;

/** Размер обычного окна; null — свёрнуто, развёрнуто, на весь экран или данные неверны. */
export function windowSize(win) {
  const { outerWidth: width, outerHeight: height, screen } = win;
  const { availWidth: w, availHeight: h } = screen;
  if (win.document.visibilityState === 'hidden' || win.document.fullscreenElement) return null;
  if (![width, height, w, h].every(Number.isInteger) || width < MIN_W || height < MIN_H) return null;
  if (width > w + 32 || height > h + 32 || (width >= w - 8 && height >= h - 8)) return null;
  return { width, height };
}

/** Где и какого размера должно быть окно, чтобы целиком остаться на текущем экране. */
export function placeWindow(size, win) {
  const { availWidth: w, availHeight: h, availLeft = 0, availTop = 0 } = win.screen;
  const width = Math.min(size.width, w), height = Math.min(size.height, h);
  const inside = (at, from, room) => Math.max(from, Math.min(at, from + room));
  return { width, height, x: inside(win.screenX, availLeft, w - width), y: inside(win.screenY, availTop, h - height) };
}

const validSize = (s) => !!s && [s.width, s.height].every(Number.isInteger) && s.width >= MIN_W && s.height >= MIN_H;

export function restoreWindow(win, store) {
  if (win.location.hash !== '#net2prj-window' || win.top !== win) return;
  const key = 'windowSize';
  const { outerWidth: ow, outerHeight: oh, screen } = win;
  const maximized = ow >= screen.availWidth - 8 && oh >= screen.availHeight - 8 && ow <= screen.availWidth + 32 && oh <= screen.availHeight + 32;
  const last = store.get(key, null);
  // Развёрнутое окно браузер восстановил намеренно — его не трогаем.
  if (!maximized && ow > 0 && oh > 0) {
    const to = placeWindow(validSize(last) ? last : { width: ow, height: oh }, win);
    try {
      if (to.width !== ow || to.height !== oh) win.resizeTo(to.width, to.height);
      if (to.x !== win.screenX || to.y !== win.screenY) win.moveTo(to.x, to.y);
    } catch { /* геометрией управляет браузер */ }
  }
  let timer;
  function save() {
    clearTimeout(timer);
    const size = windowSize(win);
    if (!size) return; // остаётся последний нормальный размер
    try { store.set(key, size); } catch { /* хранилище недоступно */ }
  }
  win.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(save, 300);
  });
  win.addEventListener('pagehide', save);
}
