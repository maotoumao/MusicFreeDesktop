[Code]
// 安装程序的自绘界面：首页、自定义安装、更新 / 已装同版本 / 已装更新版本、安装中、完成、取消确认
// 页面流程仍走 Inno 自己的向导（wpSelectDir → wpPreparing → wpInstalling → wpFinished），原生控件藏起来，界面画在上面。
// 关闭程序 / 重启提示等少见页面出现时，退回原生向导（EnterNativeMode）
const
  V_NONE = 0;
  V_HOME = 1;
  V_CUSTOM = 2;
  V_UPDATE = 3;
  V_SAME = 4;
  V_NEWER = 5;
  V_INSTALLING = 6;
  V_DONE = 7;

  R_BRAND = 1;
  R_TITLE = 2;
  R_BODY = 3;
  R_WIDE = 4;
  R_PAIR = 5;
  R_LEGAL = 6;
  R_LINK = 7;
  R_LOCATION = 8;
  R_INPUT = 9;
  R_CHECK = 10;
  R_PROGRESS = 11;
  R_CARD = 12;

  UNINSTALL_KEY = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{{#MyAppId}}_is1';

var
  View, StartView: Integer;
  InstalledVersion: String;
  DesktopIcon, DesktopTouched, AllowNext, NativeMode, ApplyTasks: Boolean;
  // 原生向导的尺寸与位置，退回原生界面时还原
  NatClientW, NatClientH, NatNextL, NatNextT, NatBackL, NatBackT, NatCancelL, NatCancelT: Integer;
  NatDirL, NatDirT, NatDirW, NatDirH: Integer;
  NatStyle: TFormBorderStyle;
  NatColor: TColor;
  NatDirParent: TWinControl;
  NatDirBorder: TBorderStyle;
  NatDirColor, NatDirFontColor: TColor;
  NatDirFontName: String;
  NatDirFontHeight: Integer;

  BgImg, CapMinN, CapMinH, CapCloseN, CapCloseH: TBitmapImage;
  WideN, WideH, HalfLN, HalfLH, HalfRN, HalfRH, ChangeN, ChangeH: TBitmapImage;
  InputImg, CheckOff, CheckOn, TrackImg, FillImg, CardImg: TBitmapImage;
  WideT, HalfLT, HalfRT, ChangeT: TLabel;
  BrandLbl, VerLbl, TitleLbl, BodyLbl, HomeSiteLbl, LicenseLbl, DotLbl, UsageLbl, CustomLbl: TLabel;
  BackLbl, SiteLbl, LocationLbl, DesktopLbl, StepLbl, PctLbl, QrNameLbl, Qr1Lbl, Qr2Lbl: TLabel;

  // 当前画面的行：行号与它前面的间距
  Rows, Gaps: array of Integer;
  ShowVersion, ShowCustomLink, BodyIsLink: Boolean;
  FootLink: TLabel;

  CancelForm: TSetupForm;
  CancelExit: Boolean;
  PrepTimerId: LongWord;

{ ---------- 版本判断 ---------- }

// 语义化版本比较：先比主版本号，相同再比预发布标识（正式版高于预发布，数字标识按数值比）

function IsDigits(const S: String): Boolean;
var
  I: Integer;
begin
  Result := S <> '';
  for I := 1 to Length(S) do
    if (S[I] < '0') or (S[I] > '9') then
      Result := False;
end;

// 取出点分隔的下一段，并从 S 里去掉
function NextIdent(var S: String): String;
var
  P: Integer;
begin
  P := Pos('.', S);
  if P = 0 then
  begin
    Result := S;
    S := '';
  end else
  begin
    Result := Copy(S, 1, P - 1);
    S := Copy(S, P + 1, Length(S));
  end;
end;

function ComparePrerelease(A, B: String): Integer;
var
  X, Y: String;
begin
  if A = B then Result := 0
  else if A = '' then Result := 1
  else if B = '' then Result := -1
  else
  begin
    Result := 0;
    while (Result = 0) and ((A <> '') or (B <> '')) do
    begin
      if A = '' then Result := -1
      else if B = '' then Result := 1
      else
      begin
        X := NextIdent(A);
        Y := NextIdent(B);
        // 数字段按数值比：语义化版本不允许前导零，先比位数再逐位比，不受整数范围限制
        if IsDigits(X) and IsDigits(Y) then
        begin
          Result := Length(X) - Length(Y);
          if Result = 0 then
            Result := CompareStr(X, Y);
        end
        else if IsDigits(X) then Result := -1
        else if IsDigits(Y) then Result := 1
        else Result := CompareStr(X, Y);
      end;
    end;
  end;
end;

// 返回 A 与 B 的大小关系（>0 / 0 / <0）；版本号解析不了时返回 0
function CompareVersionStr(const A, B: String): Integer;
var
  BaseA, BaseB, PreA, PreB: String;
  PA, PB: Int64;
begin
  BaseA := A;
  PreA := '';
  if Pos('-', A) > 0 then
  begin
    BaseA := Copy(A, 1, Pos('-', A) - 1);
    PreA := Copy(A, Pos('-', A) + 1, Length(A));
  end;
  BaseB := B;
  PreB := '';
  if Pos('-', B) > 0 then
  begin
    BaseB := Copy(B, 1, Pos('-', B) - 1);
    PreB := Copy(B, Pos('-', B) + 1, Length(B));
  end;
  Result := 0;
  if not StrToVersion(BaseA, PA) or not StrToVersion(BaseB, PB) then
    Exit;
  Result := ComparePackedVersion(PA, PB);
  if Result = 0 then
    Result := ComparePrerelease(PreA, PreB);
end;

// 0：同版本；-1：已装的更新；1：其余情况（含比不出来）走更新
function CompareWithInstalled: Integer;
begin
  if InstalledVersion = '{#MyAppVersion}' then
    Result := 0
  else if CompareVersionStr(InstalledVersion, '{#MyAppVersion}') > 0 then
    Result := -1
  else
    Result := 1;
end;

function InitialView: Integer;
begin
  if not RegQueryStringValue(HKA, UNINSTALL_KEY, 'DisplayVersion', InstalledVersion) or (InstalledVersion = '') then
    Result := V_HOME
  else
    case CompareWithInstalled of
      0: Result := V_SAME;
      -1: Result := V_NEWER;
    else
      Result := V_UPDATE;
    end;
end;

function InstalledExe: String;
var
  Dir: String;
begin
  if not RegQueryStringValue(HKA, UNINSTALL_KEY, 'InstallLocation', Dir) or (Dir = '') then
    Dir := WizardDirValue;
  Result := AddBackslash(Dir) + '{#MyAppExeName}';
end;

{ ---------- 动作 ---------- }

procedure ApplyDesktopTask;
begin
  if DesktopIcon then
    WizardSelectTasks('desktopicon')
  else
    WizardSelectTasks('!desktopicon');
end;

procedure StartInstall;
begin
  AllowNext := True;
  try
    WizardForm.NextButton.OnClick(WizardForm.NextButton);
  finally
    AllowNext := False;
  end;
end;

procedure Finish(Launch: Boolean);
begin
  if WizardForm.RunList.Items.Count > 0 then
    WizardForm.RunList.Checked[0] := Launch;
  WizardForm.NextButton.OnClick(WizardForm.NextButton);
end;

// 打不开（程序文件被删、被移动）时提示错误并留在当前画面，同版本时还能重新安装
procedure OpenInstalledAndQuit;
var
  Code: Integer;
begin
  if ShellExecAsOriginalUser('', InstalledExe, '', '', SW_SHOWNORMAL, ewNoWait, Code) then
    WizardForm.Close
  else
    MsgBox(SysErrorMessage(Code), mbError, MB_OK);
end;

procedure ShowView(V: Integer); forward;

procedure OnWideClick(Sender: TObject);
begin
  case View of
    V_HOME, V_CUSTOM, V_UPDATE: StartInstall;
    V_NEWER: OpenInstalledAndQuit;
    V_DONE: Finish(True);
  end;
end;

procedure OnHalfLeftClick(Sender: TObject);
begin
  OpenInstalledAndQuit;
end;

procedure OnHalfRightClick(Sender: TObject);
begin
  StartInstall;
end;

procedure OnCustomClick(Sender: TObject);
begin
  ShowView(V_CUSTOM);
end;

procedure OnBackClick(Sender: TObject);
begin
  ShowView(V_HOME);
end;

procedure OnLicenseClick(Sender: TObject);
begin
  OpenUrl(CustomMessage('LicenseUrl'));
end;

procedure OnUsageClick(Sender: TObject);
begin
  OpenUrl(CustomMessage('UsageUrl'));
end;

procedure OnSiteClick(Sender: TObject);
begin
  OpenUrl(CustomMessage('SiteUrl'));
end;

procedure OnChangeClick(Sender: TObject);
begin
  WizardForm.DirBrowseButton.OnClick(WizardForm.DirBrowseButton);
end;

procedure OnInputClick(Sender: TObject);
begin
  WizardForm.ActiveControl := WizardForm.DirEdit;
end;

procedure OnCheckClick(Sender: TObject);
begin
  DesktopIcon := not DesktopIcon;
  DesktopTouched := True;
  CheckOn.Visible := DesktopIcon;
  CheckOff.Visible := not DesktopIcon;
end;

procedure OnMinClick(Sender: TObject);
begin
  SkinMinimize(WizardForm);
end;

procedure OnCloseClick(Sender: TObject);
begin
  if View = V_DONE then
    Finish(False)
  else
    WizardForm.CancelButton.OnClick(WizardForm.CancelButton);
end;
