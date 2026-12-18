# Сборка NET2PRJ

Здесь описано, как собрать установщики для macOS и Windows, образ Docker и как выпустить новую версию.
Про то, что умеет программа и как ею пользоваться, — в [README.md](README.md).

## Из чего состоит

NET2PRJ — это сервер на Node.js (встроенные `node:http` и `node:sqlite`, без пакетов npm)
и веб-интерфейс из папки `public/`. Настольная версия — тот же сервер плюс программа запуска
[`desktop/launcher.mjs`](desktop/launcher.mjs) и официальный Node.js, вложенный в пакет.
Пользователю ничего ставить не нужно.

| Что | Где получается | Чем собирается |
|---|---|---|
| macOS: `NET2PRJ.app` в `.dmg` (Apple Silicon + Intel) | `dist/NET2PRJ-<версия>-macos-universal.dmg` | `node packaging/build.mjs mac` на Mac |
| Windows: установщик | `dist/NET2PRJ-<версия>-windows-x64-setup.exe` (и `arm64`) | `build.mjs win` + Inno Setup 6 |
| Windows: переносная версия | `dist/NET2PRJ-<версия>-windows-x64-portable.zip` | `node packaging/build.mjs win` на любой ОС |
| Сервер для NAS | образ Docker `net2prj` | `docker compose build` |

Версия задаётся в одном месте — поле `version` в [package.json](package.json). Её берут сервер
(`/api/version`, окно «Настройки»), `Info.plist`, имена файлов и установщик Windows.

## Что нужно

- Node.js 22.13 или новее (для сборки; в пакет кладётся свой Node);
- доступ к `nodejs.org` при первой сборке: архивы Node скачиваются в `packaging/.cache/`
  и проверяются по `SHASUMS256.txt`. Какая версия Node встраивается — в
  [packaging/node-version.txt](packaging/node-version.txt): `24` — последняя 24.x,
  или точная, например `24.11.1`. Можно переопределить: `NODE_VERSION=24.11.1 node packaging/build.mjs …`;
- для `.dmg` — macOS с Xcode или Command Line Tools (`swiftc`, `lipo`, `codesign`, `hdiutil`);
- для `setup.exe` — Windows и [Inno Setup 6](https://jrsoftware.org/isinfo.php).

Перед сборкой — тесты:

```bash
npm test
```

## macOS

```bash
node packaging/build.mjs mac
```

Получится `dist/NET2PRJ.app` и `dist/NET2PRJ-<версия>-macos-universal.dmg`. Внутри — Node
для обеих архитектур, склеенный через `lipo`, поэтому пакет заметно больше, чем для одной.

Ключи:

- `--arch arm64` или `--arch x64` — только одна архитектура, пакет вдвое меньше;
- `--no-dmg` — только `.app`;
- `--browser-window` — без родной оболочки: окно открывается через Chrome/Edge (как в 0.2.0);
- `--system-node` — без встроенного Node: `.app` запустит Node, установленный в системе
  (`/opt/homebrew/bin`, `/usr/local/bin`). Сборка не требует сети; удобно для проверки на своём Mac.

Приложение подписано «ad-hoc» (`codesign -s -`), без сертификата Apple Developer. Поэтому
при первом запуске скачанного `.dmg` macOS скажет, что разработчик не проверен. Откройте так:
щелчок правой кнопкой по NET2PRJ в «Программах» → «Открыть» → «Открыть», либо

```bash
xattr -dr com.apple.quarantine /Applications/NET2PRJ.app
```

Для распространения без этого шага нужны сертификат Developer ID и нотаризация (`notarytool`) —
в сценарий не входят.

Как устроен `.app`. `Contents/MacOS/NET2PRJ` — родная оболочка на Swift
([packaging/macos/NET2PRJ.swift](packaging/macos/NET2PRJ.swift), собирается `swiftc` для arm64 и x86_64).
У неё своё окно WebKit, свой значок в Dock и русское меню: «Правка» (копировать, вставить),
«Вид» (обновить ⌘R, масштаб ⌘+ / ⌘−), «Открыть папку данных», «Открыть журнал».
Оболочка запускает `Contents/Resources/node app/desktop/launcher.mjs --embedded`. Тот находит
уже работающий сервер, берёт адрес NAS из `config.json` или поднимает локальный сервер и
сообщает адрес строкой `NET2PRJ_URL=…`. Закрытие окна завершает программу; локальный сервер
останавливается сам через ~3 минуты (если не включён `keepRunning`). Если сервер пропал
(например, после сна), оболочка один раз поднимает его заново; вручную — ⌘R.

## Windows

Шаг 1 — подготовить файлы и переносной ZIP (можно на Mac или Linux):

```bash
node packaging/build.mjs win --arch x64
```

Получится `dist/win-x64/NET2PRJ/` и `dist/NET2PRJ-<версия>-windows-x64-portable.zip`.
`runtime\NET2PRJ.exe` — это официальный `node.exe`, переведённый в подсистему Windows GUI
(одно поле в PE-заголовке), чтобы при запуске не появлялось окно консоли. Цифровая подпись
Node от этого становится недействительной; SmartScreen может предупредить при первом запуске
(«Подробнее» → «Выполнить в любом случае»).

Готовый ZIP той же версии не перезаписывается. Для повторной сборки поднимите версию или добавьте `--force`.
Перед упаковкой проверяется, что все файлы интерфейса вошли в сборку ([packaging/check-app.mjs](packaging/check-app.mjs)).

Шаг 2 — установщик (на Windows с Inno Setup 6):

```powershell
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" /DAppVersion=1.0.4 /DArch=x64 packaging\windows\net2prj.iss
```

Установщик ([packaging/windows/net2prj.iss](packaging/windows/net2prj.iss)):

- ставит без прав администратора в `%LOCALAPPDATA%\Programs\NET2PRJ`
  (или для всех пользователей, если выбрать это в первом окне);
- создаёт ярлыки в меню «Пуск» и, по желанию, на рабочем столе;
- спрашивает режим работы и записывает `%APPDATA%\NET2PRJ\config.json`:
  «только этот компьютер», «этот компьютер — сервер для сети» или «подключаться к общему серверу» (адрес NAS);
- по желанию добавляет автозапуск сервера при входе в Windows;
- при удалении не трогает данные в `%APPDATA%\NET2PRJ`.

При первом запуске в режиме «сервер для сети» брандмауэр Windows спросит разрешение — разрешите
для частных сетей.

## GitHub Actions

[.github/workflows/installers.yml](.github/workflows/installers.yml) собирает всё сразу:
тесты → `.dmg` (universal) на `macos-latest` → `setup.exe` и `.zip` для x64 и arm64 на `windows-latest`.

- Вручную: GitHub → Actions → «Установщики» → Run workflow. Файлы — в Artifacts запуска.
- Выпуск версии: поднять `version` в `package.json`, закоммитить и поставить тег:

```bash
git tag v0.2.0 && git push origin main v0.2.0
```

  После сборки появится GitHub Release с `.dmg`, `setup.exe` и `.zip`.
  Проверьте адреса через `git remote -v`. Если Forgejo настроен отдельным удалённым репозиторием, отправьте туда ветку отдельно. Сборка идёт только в GitHub.

## Docker (NAS)

```bash
docker compose up -d --build
```

Образ — `node:24-alpine`, данные в `./data` рядом с `compose.yaml`. Подробнее — в README.

## Иконки

Источник — [public/icon.svg](public/icon.svg). Готовые `icon.icns`, `icon.ico` и `icon-512.png`
лежат в `packaging/icons/` и хранятся в git. После изменения SVG пересоберите их на Mac:

```bash
./packaging/make-icons.sh
```

Нужен `rsvg-convert` (`brew install librsvg`).

## Проверка собранного пакета

Автоматическая проверка в настоящем окне Edge или Chrome, с временной базой и временным профилем:

```powershell
node packaging\smoke.mjs --app "$env:LOCALAPPDATA\Programs\NET2PRJ" --out dist\smoke
```

Она проверяет список проектов, DDS, импорт учебной сети из Excel, оба масштаба, размер окна после
перезапуска, узкое окно и другой DPI. Снимки экрана и `report.json` остаются в `dist\smoke`.
На Mac без `--app` так же проверяются исходники в Chrome. В GitHub Actions проверка идёт для
установленного `setup.exe` и для переносного ZIP (x64).

Вручную:

1. Запустить NET2PRJ. Должно открыться окно с демо-проектом DDS: на macOS — своё окно
   и значок в Dock, на Windows — Edge или Chrome в режиме приложения.
2. Windows: запустить ещё раз — откроется второе окно к тому же серверу, второго сервера не будет.
   macOS: щелчок по значку в Dock выводит окно вперёд.
3. Закрыть все окна — через ~3 минуты локальный сервер остановится сам.
4. Удалить задачу — должен появиться вопрос «Удалить…?»; «Настройки» → «Выгрузить всё в JSON» — окно сохранения файла.
5. Журнал: `~/Library/Application Support/NET2PRJ/net2prj.log` (macOS) или
   `%APPDATA%\NET2PRJ\net2prj.log` (Windows).

Без окна, с выводом в терминал (разработка):

```bash
npm run desktop
```

## Структура

```
desktop/launcher.mjs          запуск настольной версии: config.json, поиск порта, окно
packaging/build.mjs           сборка mac/win, загрузка и проверка Node, правка PE
packaging/check-app.mjs       все ли файлы интерфейса вошли в сборку
packaging/smoke.mjs           проверка готового приложения в окне браузера
packaging/node-version.txt    какая версия Node встраивается
packaging/macos/NET2PRJ.swift родная оболочка macOS (окно WebKit, меню, Dock)
packaging/windows/net2prj.iss сценарий Inno Setup
packaging/icons/              иконки для .app и .exe
packaging/make-icons.sh       иконки из public/icon.svg
packaging/png2ico.mjs         сборка .ico из PNG
.github/workflows/            CI: установщики и выпуск
```
