; NET2PRJ — установщик для Windows (Inno Setup 6).
; Сначала: node packaging\build.mjs win --arch x64
; Затем:   iscc /DAppVersion=1.0.4 /DArch=x64 packaging\windows\net2prj.iss
; Результат: dist\NET2PRJ-<версия>-windows-<arch>-setup.exe
;
; Установка без прав администратора (в %LOCALAPPDATA%\Programs\NET2PRJ),
; данные пользователя — в %APPDATA%\NET2PRJ и при удалении программы сохраняются.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef Arch
  #define Arch "x64"
#endif
#define SrcDir "..\..\dist\win-" + Arch + "\NET2PRJ"

[Setup]
AppId={{7B1E6D2C-4C1E-4E55-9C6A-2E0F2B3A9D41}
AppName=NET2PRJ
AppVersion={#AppVersion}
AppVerName=NET2PRJ {#AppVersion}
AppPublisher=NET2PRJ
DefaultDirName={autopf}\NET2PRJ
DefaultGroupName=NET2PRJ
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\..\dist
OutputBaseFilename=NET2PRJ-{#AppVersion}-windows-{#Arch}-setup
SetupIconFile=..\icons\icon.ico
UninstallDisplayIcon={app}\NET2PRJ.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
#if Arch == "x64"
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#else
ArchitecturesAllowed=arm64
ArchitecturesInstallIn64BitMode=arm64
#endif
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Ярлык на рабочем столе"; GroupDescription: "Ярлыки:"
Name: "autostart"; Description: "Запускать сервер при входе в Windows (для режима «сервер для сети»)"; GroupDescription: "Дополнительно:"; Flags: unchecked

[Files]
Source: "{#SrcDir}\runtime\NET2PRJ.exe"; DestDir: "{app}\runtime"; Flags: ignoreversion
Source: "{#SrcDir}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#SrcDir}\NET2PRJ.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SrcDir}\README.txt"; DestDir: "{app}"; Flags: ignoreversion isreadme

[InstallDelete]
; убрать файлы прошлой версии приложения (данные лежат отдельно, в %APPDATA%)
Type: filesandordirs; Name: "{app}\app"

[Icons]
Name: "{group}\NET2PRJ"; Filename: "{app}\runtime\NET2PRJ.exe"; Parameters: """{app}\app\desktop\launcher.mjs"""; WorkingDir: "{app}"; IconFilename: "{app}\NET2PRJ.ico"
Name: "{group}\Папка данных NET2PRJ"; Filename: "{userappdata}\NET2PRJ"
Name: "{group}\Удалить NET2PRJ"; Filename: "{uninstallexe}"
Name: "{autodesktop}\NET2PRJ"; Filename: "{app}\runtime\NET2PRJ.exe"; Parameters: """{app}\app\desktop\launcher.mjs"""; WorkingDir: "{app}"; IconFilename: "{app}\NET2PRJ.ico"; Tasks: desktopicon; Check: NeedDesktopShortcut
Name: "{userstartup}\NET2PRJ (сервер)"; Filename: "{app}\runtime\NET2PRJ.exe"; Parameters: """{app}\app\desktop\launcher.mjs"" --no-window"; WorkingDir: "{app}"; IconFilename: "{app}\NET2PRJ.ico"; Tasks: autostart

[Run]
Filename: "{app}\runtime\NET2PRJ.exe"; Parameters: """{app}\app\desktop\launcher.mjs"""; WorkingDir: "{app}"; Description: "Запустить NET2PRJ"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{cmd}"; Parameters: "/c taskkill /f /im NET2PRJ.exe"; Flags: runhidden; RunOnceId: "StopNet2prj"

[Code]
var
  ModePage: TInputOptionWizardPage;
  ServerPage: TInputQueryWizardPage;

// При обновлении на месте сохраняем ярлык целиком, включая пользовательские параметры.
function NeedDesktopShortcut(): Boolean;
var
  LinkPath: String;
  Shell, Shortcut: Variant;
begin
  LinkPath := ExpandConstant('{autodesktop}\NET2PRJ.lnk');
  Result := not FileExists(LinkPath);
  if Result then Exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Shortcut := Shell.CreateShortcut(LinkPath);
    Result := CompareText(Shortcut.TargetPath, ExpandConstant('{app}\runtime\NET2PRJ.exe')) <> 0;
  except
    Log('Не удалось прочитать ярлык NET2PRJ. Оставляем его без изменений.');
    Result := False;
  end;
end;

function ConfigPath(): String;
begin
  Result := ExpandConstant('{userappdata}\NET2PRJ\config.json');
end;

function JsonEscape(const S: String): String;
begin
  Result := S;
  StringChangeEx(Result, '\', '\\', True);
  StringChangeEx(Result, '"', '\"', True);
end;

procedure InitializeWizard();
begin
  ModePage := CreateInputOptionPage(wpSelectTasks,
    'Режим работы', 'Где будет храниться общий план?',
    'Настройки записываются в %APPDATA%\NET2PRJ\config.json; их можно поменять позже. ' +
    'Если файл уже есть (повторная установка), он не изменяется.',
    True, False);
  ModePage.Add('Только на этом компьютере');
  ModePage.Add('Этот компьютер — сервер: открыть план другим компьютерам сети');
  ModePage.Add('Подключаться к общему серверу (NAS или другой компьютер)');
  ModePage.SelectedValueIndex := 0;

  ServerPage := CreateInputQueryPage(ModePage.ID,
    'Адрес сервера', 'Куда подключаться?',
    'Например http://nas:8080 или адрес в Tailscale http://100.64.0.12:8080');
  ServerPage.Add('Адрес:', False);
  ServerPage.Values[0] := 'http://';
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if (PageID = ModePage.ID) and FileExists(ConfigPath()) then
    Result := True;
  if PageID = ServerPage.ID then
    Result := FileExists(ConfigPath()) or (ModePage.SelectedValueIndex <> 2);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  V: String;
begin
  Result := True;
  if CurPageID = ServerPage.ID then begin
    V := Trim(ServerPage.Values[0]);
    if (V = '') or (V = 'http://') or (V = 'https://') then begin
      MsgBox('Укажите адрес сервера, например http://nas:8080', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Json, Server, Host, Keep: String;
begin
  if (CurStep <> ssPostInstall) or FileExists(ConfigPath()) then
    Exit;
  Server := '';
  Host := '127.0.0.1';
  Keep := 'false';
  case ModePage.SelectedValueIndex of
    1: begin Host := '0.0.0.0'; Keep := 'true'; end;
    2: Server := JsonEscape(Trim(ServerPage.Values[0]));
  end;
  Json :=
    '{' + #13#10 +
    '  "server": "' + Server + '",' + #13#10 +
    '  "port": 8080,' + #13#10 +
    '  "host": "' + Host + '",' + #13#10 +
    '  "keepRunning": ' + Keep + ',' + #13#10 +
    '  "browser": "auto"' + #13#10 +
    '}' + #13#10;
  ForceDirectories(ExpandConstant('{userappdata}\NET2PRJ'));
  SaveStringToFile(ConfigPath(), Json, False);
end;
