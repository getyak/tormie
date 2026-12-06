[Setup]
AppId={{4B441AA9-029D-4E36-81C9-43A74888A1AC}
AppName=Tormie (Windows Preview)
AppVersion={#ReleaseVersion}
AppPublisher=Tormie
AppPublisherURL=https://tormie.com/
AppSupportURL=https://tormie.com/support/
DefaultDirName={localappdata}\Programs\Tormie Windows Preview
DefaultGroupName=Tormie
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0.22000
OutputDir={#OutputPath}
OutputBaseFilename=Tormie-Windows-x64-Setup
WizardStyle=modern
UninstallDisplayIcon={app}\Tormie.Windows.App.exe
CloseApplications=yes

[Files]
Source: "{#PayloadPath}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Tormie (Windows Preview)"; Filename: "{app}\Tormie.Windows.App.exe"; WorkingDir: "{app}"

[Run]
Filename: "{app}\Tormie.Windows.App.exe"; Description: "Open Tormie"; Flags: postinstall nowait skipifsilent
