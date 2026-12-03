[Setup]
AppId=SnapWrap.PackingStation
AppName=Snap Wrap
AppVersion=0.2.7
DefaultDirName={localappdata}\Programs\Snap Wrap
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
OutputDir=..\release
OutputBaseFilename=SnapWrap-Setup-0.2.7-x64
Compression=lzma2/fast
SolidCompression=yes
SetupIconFile=..\ui\snap-wrap.ico
UninstallDisplayIcon={app}\SnapWrap.exe
AppMutex=SnapWrap.Desktop

[Files]
Source: "..\dist\SnapWrap\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\Snap Wrap"; Filename: "{app}\SnapWrap.exe"; IconFilename: "{app}\_internal\ui\snap-wrap.ico"; AppUserModelID: "SnapWrap.PackingStation"
Name: "{userdesktop}\Snap Wrap"; Filename: "{app}\SnapWrap.exe"; IconFilename: "{app}\_internal\ui\snap-wrap.ico"; AppUserModelID: "SnapWrap.PackingStation"; Tasks: desktopicon

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked

[Code]
var DataPage: TInputDirWizardPage;

function InitializeSetup(): Boolean;
var Key, Version: String;
begin
  Key := 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := (RegQueryStringValue(HKLM32, Key, 'pv', Version) or
             RegQueryStringValue(HKCU, Key, 'pv', Version)) and
            (Version <> '') and (Version <> '0.0.0.0');
  if not Result then
    MsgBox('Install Microsoft Edge WebView2 Evergreen Runtime from https://developer.microsoft.com/microsoft-edge/webview2 and run setup again.', mbInformation, MB_OK);
end;

procedure InitializeWizard;
begin
  DataPage := CreateInputDirPage(wpSelectDir, 'Parcel storage', 'Where should Snap Wrap save recordings?',
    'Choose your existing Packing Data folder to keep using its parcels, or choose a new folder for a pilot.', False, '');
  DataPage.Add('Packing Data folder');
  DataPage.Values[0] := GetIniString('storage', 'folder', ExpandConstant('{userdocs}\Snap Wrap\Packing Data'),
    ExpandConstant('{localappdata}\Snap Wrap\station.ini'));
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = DataPage.ID) and
    (Pos(Uppercase(AddBackslash(ExpandFileName(WizardDirValue))),
         Uppercase(AddBackslash(ExpandFileName(DataPage.Values[0])))) = 1) then begin
    MsgBox('Choose an evidence folder outside the application installation.', mbError, MB_OK);
    Result := False;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Settings: String;
begin
  if CurStep = ssPostInstall then begin
    ForceDirectories(ExpandConstant('{localappdata}\Snap Wrap'));
    Settings := '[storage]' + #13#10 + 'folder=' + DataPage.Values[0] + #13#10;
    if not SaveStringToFile(ExpandConstant('{localappdata}\Snap Wrap\station.ini'), UTF8Encode(Settings), False) then
      RaiseException('Could not save the evidence folder setting.');
  end;
end;
