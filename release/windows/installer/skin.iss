; 自绘界面的公共部分：位图、控件、悬停与拖动。安装和卸载共用
; 界面是 640×420 的无边框窗口：整窗一张背景位图 + 透明 TLabel + 位图按钮，
; 位图在 assets.html 里按 100/125/150/175/200% 预先渲染，底色都是窗口底色，不依赖透明混合

[Files]
; solidbreak：位图单独成一个压缩块。否则和程序文件同块，启动时解出位图要先解压整个程序
Source: "windows\installer\assets\*.png"; Flags: dontcopy solidbreak
; 卸载界面也要背景和进度条：随程序装进 {app}\uninstall-ui，卸载时一起删掉
Source: "windows\installer\assets\bg-1??.png"; DestDir: "{app}\uninstall-ui"; Flags: ignoreversion
Source: "windows\installer\assets\bg-2??.png"; DestDir: "{app}\uninstall-ui"; Flags: ignoreversion
Source: "windows\installer\assets\track*.png"; DestDir: "{app}\uninstall-ui"; Flags: ignoreversion

[Code]
type
  TSkinPoint = record
    X, Y: Longint;
  end;

  // 可点击区域：按钮（常态 / 悬停两张图）或文字链接（悬停换色），也用来判断「这里不能拖动窗口」
  TSkinHot = record
    Area: TControl;
    Normal, Hover: TBitmapImage;
    Link: TLabel;
    LinkColor, LinkHoverColor: TColor;
    Over: Boolean;
  end;

const
  SKIN_W = 640;
  SKIN_H = 420;
  SKIN_COL = 304;         // 右侧内容列的 x
  SKIN_COL_W = 296;       // 右侧内容列的宽度

  // TColor 是 $BBGGRR
  COL_BG = $121212;
  COL_TEXT = $F5F5F4;
  COL_MUTED = $A8A8A7;    // rgba(244,245,245,.66) 叠在 #121212 上
  COL_FAINT = $8F8F8E;    // rgba(244,245,245,.55)
  COL_DIM = $6E6E6D;      // 取消确认时变暗的品牌行
  COL_BRAND = $99D334;    // #34D399
  COL_BRAND_HOVER = $AADE4F; // #4FDEAA
  COL_ON_BRAND = $1B2804; // #04281B
  COL_INPUT = $1D1D1B;    // #1B1D1D
  COL_BORDER = $2A2A2A;   // Win10 窗口描边

  GWL_STYLE = -16;
  GCL_STYLE = -26;
  WS_MINIMIZEBOX = $20000;
  WS_SYSMENU = $80000;
  CS_DROPSHADOW = $20000;
  WM_NCHITTEST = $84;
  WM_NCLBUTTONDBLCLK = $A3;
  WM_SYSCOMMAND = $112;
  SC_MINIMIZE = $F020;
  HTCLIENT = 1;
  HTCAPTION = 2;
  DWMWA_WINDOW_CORNER_PREFERENCE = 33;
  DWMWCP_ROUND = 2;

var
  SkinAssetDir: String;
  SkinScale: Integer;     // 选用的位图档位（百分比）
  SkinDpi: Integer;       // 系统 DPI（Setup 是系统级 DPI 感知）
  SkinExact: Boolean;     // 位图档位与系统缩放一致，不用拉伸
  SkinHots: array of TSkinHot;
  SkinTimerId: LongWord;
  SkinSubclassCb: NativeInt;
  SkinSubclassed: array of HWND;
  SkinBorder: array of TPanel;

function GetCursorPos(var P: TSkinPoint): Boolean; external 'GetCursorPos@user32.dll stdcall';
function ScreenToClient(Wnd: HWND; var P: TSkinPoint): Boolean; external 'ScreenToClient@user32.dll stdcall';
function GetForegroundWindow: HWND; external 'GetForegroundWindow@user32.dll stdcall';
function SetTimer(Wnd: HWND; IdEvent, Elapse: LongWord; TimerFunc: NativeInt): LongWord; external 'SetTimer@user32.dll stdcall';
function KillTimer(Wnd: HWND; IdEvent: LongWord): Boolean; external 'KillTimer@user32.dll stdcall';
function GetWindowLong(Wnd: HWND; Index: Integer): Longint; external 'GetWindowLongW@user32.dll stdcall';
function SetWindowLong(Wnd: HWND; Index: Integer; NewLong: Longint): Longint; external 'SetWindowLongW@user32.dll stdcall';
function GetClassLong(Wnd: HWND; Index: Integer): LongWord; external 'GetClassLongW@user32.dll stdcall';
function SetClassLong(Wnd: HWND; Index: Integer; NewLong: LongWord): LongWord; external 'SetClassLongW@user32.dll stdcall';
function SetWindowSubclass(Wnd: HWND; Proc: NativeInt; IdSubclass, RefData: LongWord): Boolean; external 'SetWindowSubclass@comctl32.dll stdcall';
function RemoveWindowSubclass(Wnd: HWND; Proc: NativeInt; IdSubclass: LongWord): Boolean; external 'RemoveWindowSubclass@comctl32.dll stdcall';
function DefSubclassProc(Wnd: HWND; Msg: LongWord; WParam: WPARAM; LParam: LPARAM): LRESULT; external 'DefSubclassProc@comctl32.dll stdcall';
function GetDC(Wnd: HWND): HWND; external 'GetDC@user32.dll stdcall';
function ReleaseDC(Wnd: HWND; DC: HWND): Integer; external 'ReleaseDC@user32.dll stdcall';
function GetDeviceCaps(DC: HWND; Index: Integer): Integer; external 'GetDeviceCaps@gdi32.dll stdcall';
function DwmSetWindowAttribute(Wnd: HWND; Attr: LongWord; var Value: Integer; Size: LongWord): Integer; external 'DwmSetWindowAttribute@dwmapi.dll stdcall delayload';

function SkinIsWin11: Boolean;
var
  V: TWindowsVersion;
begin
  GetWindowsVersionEx(V);
  Result := (V.Major >= 10) and (V.Build >= 22000);
end;

{ ---------- 位图 ---------- }

// 按系统 DPI 选位图档位：取不小于当前缩放的最近一档，超过 200% 用 200% 拉伸。
// 不用 ScaleX/ScaleY：它们按对话框字体度量换算，台阶粗、X/Y 还不等比，对不上位图档位
procedure SkinInitAssets(const Dir: String);
var
  DC: HWND;
begin
  SkinAssetDir := AddBackslash(Dir);
  DC := GetDC(0);
  SkinDpi := GetDeviceCaps(DC, 88); // LOGPIXELSX
  ReleaseDC(0, DC);
  if SkinDpi <= 0 then
    SkinDpi := 96;
  if SkinDpi <= 96 then SkinScale := 100
  else if SkinDpi <= 120 then SkinScale := 125
  else if SkinDpi <= 144 then SkinScale := 150
  else if SkinDpi <= 168 then SkinScale := 175
  else SkinScale := 200;
  SkinExact := SkinDpi = SkinScale * 96 div 100;
end;

// 设计稿像素 → 当前 DPI 的像素，四舍五入与位图导出一致
function SkinS(N: Integer): Integer;
begin
  Result := (N * SkinDpi + 48) div 96;
end;

function SkinAssetName(const Sprite: String): String;
begin
  Result := Sprite + '-' + IntToStr(SkinScale) + '.png';
end;

// 安装程序：位图打包在安装包里，用到时解到临时目录
procedure SkinExtract(const Sprite: String);
begin
  ExtractTemporaryFile(SkinAssetName(Sprite));
end;

function SkinImage(Parent: TWinControl; const Sprite: String; X, Y, W, H: Integer): TBitmapImage;
begin
  Result := TBitmapImage.Create(Parent);
  Result.Parent := Parent;
  Result.SetBounds(SkinS(X), SkinS(Y), SkinS(W), SkinS(H));
  Result.Center := False;
  Result.Stretch := not SkinExact;
  // 位图比控件小一两像素时露出的是窗口底色，不是默认的浅灰
  Result.BackColor := COL_BG;
  Result.PngImage.LoadFromFile(SkinAssetDir + SkinAssetName(Sprite));
end;

{ ---------- 文字 ---------- }

function SkinLabel(Parent: TWinControl; X, Width, Size: Integer; Bold: Boolean; Color: TColor): TLabel;
begin
  Result := TLabel.Create(Parent);
  Result.Parent := Parent;
  Result.ShowAccelChar := False;
  Result.Transparent := True;
  Result.Font.Name := CustomMessage('SkinFont');
  Result.Font.Height := -SkinS(Size);
  Result.Font.Color := Color;
  if Bold then
    Result.Font.Style := [fsBold];
  Result.Left := SkinS(X);
  if Width > 0 then
  begin
    Result.WordWrap := True;
    Result.AutoSize := True;
    Result.Width := SkinS(Width);
  end else
    Result.AutoSize := True;
end;

{ ---------- 可点击区域与悬停 ---------- }

procedure SkinAddHot(Area: TControl; Normal, Hover: TBitmapImage; Link: TLabel; LinkColor, LinkHoverColor: TColor);
var
  N: Integer;
begin
  N := GetArrayLength(SkinHots);
  SetArrayLength(SkinHots, N + 1);
  SkinHots[N].Area := Area;
  SkinHots[N].Normal := Normal;
  SkinHots[N].Hover := Hover;
  SkinHots[N].Link := Link;
  SkinHots[N].LinkColor := LinkColor;
  SkinHots[N].LinkHoverColor := LinkHoverColor;
  SkinHots[N].Over := False;
end;

// 关掉某个窗口前把它的可点击区域移出列表，免得定时器碰到已释放的控件
procedure SkinRemoveHots(Owner: TWinControl);
var
  I, N: Integer;
  Kept: array of TSkinHot;
begin
  N := 0;
  for I := 0 to GetArrayLength(SkinHots) - 1 do
    if SkinHots[I].Area.Parent <> Owner then
    begin
      SetArrayLength(Kept, N + 1);
      Kept[N] := SkinHots[I];
      N := N + 1;
    end;
  SkinHots := Kept;
end;

function SkinCursorIn(C: TControl; const Screen: TSkinPoint): Boolean;
var
  P: TSkinPoint;
begin
  Result := False;
  if not C.Visible or not C.Parent.Visible then
    Exit;
  P := Screen;
  ScreenToClient(C.Parent.Handle, P);
  Result := (P.X >= C.Left) and (P.X < C.Left + C.Width) and (P.Y >= C.Top) and (P.Y < C.Top + C.Height);
end;

procedure SkinSetOver(I: Integer; Over: Boolean);
begin
  if SkinHots[I].Over = Over then
    Exit;
  SkinHots[I].Over := Over;
  if SkinHots[I].Hover <> nil then
    SkinHots[I].Hover.Visible := Over and SkinHots[I].Normal.Visible;
  if SkinHots[I].Link <> nil then
  begin
    if Over then
      SkinHots[I].Link.Font.Color := SkinHots[I].LinkHoverColor
    else
      SkinHots[I].Link.Font.Color := SkinHots[I].LinkColor;
  end;
end;

// 控件被隐藏时也清掉悬停状态
procedure SkinResetHots;
var
  I: Integer;
begin
  for I := 0 to GetArrayLength(SkinHots) - 1 do
    SkinSetOver(I, False);
end;

procedure SkinTimerProc(Wnd: HWND; Msg: LongWord; IdEvent: LongWord; Time: LongWord);
var
  I: Integer;
  P: TSkinPoint;
  Fg: HWND;
begin
  if not GetCursorPos(P) then
    Exit;
  Fg := GetForegroundWindow;
  for I := 0 to GetArrayLength(SkinHots) - 1 do
    if (SkinHots[I].Hover <> nil) or (SkinHots[I].Link <> nil) then
      SkinSetOver(I, (SkinHots[I].Area.Parent.Handle = Fg) and SkinCursorIn(SkinHots[I].Area, P));
end;

{ ---------- 无边框窗口 ---------- }

// 光标在可点击区域外时，把命中结果改成标题栏，整窗都能拖动；双击不最大化
function SkinSubclassProc(Wnd: HWND; Msg: LongWord; WParam: WPARAM; LParam: LPARAM; IdSubclass: LongWord; RefData: LongWord): LRESULT;
var
  I: Integer;
  P: TSkinPoint;
begin
  if Msg = WM_NCLBUTTONDBLCLK then
  begin
    Result := 0;
    Exit;
  end;
  Result := DefSubclassProc(Wnd, Msg, WParam, LParam);
  if (Msg = WM_NCHITTEST) and (Result = HTCLIENT) and GetCursorPos(P) then
  begin
    for I := 0 to GetArrayLength(SkinHots) - 1 do
      if (SkinHots[I].Area.Parent.Handle = Wnd) and SkinCursorIn(SkinHots[I].Area, P) then
        Exit;
    Result := HTCAPTION;
  end;
end;

procedure SkinStartTimer;
begin
  if SkinTimerId = 0 then
    SkinTimerId := SetTimer(0, 0, 30, CreateCallback(@SkinTimerProc));
end;

procedure SkinMakeBorderless(F: TForm);
var
  Corner, N: Integer;
  H: HWND;
begin
  F.BorderStyle := bsNone;
  F.Color := COL_BG;
  F.ClientWidth := SkinS(SKIN_W);
  F.ClientHeight := SkinS(SKIN_H);
  H := F.Handle;
  // 保留最小化和系统菜单样式：任务栏按钮能正常最小化 / 还原，Alt+F4 照常可用
  SetWindowLong(H, GWL_STYLE, GetWindowLong(H, GWL_STYLE) or WS_MINIMIZEBOX or WS_SYSMENU);
  if SkinIsWin11 then
  begin
    // Win11 申请圆角（系统可能不给，不影响使用）
    Corner := DWMWCP_ROUND;
    DwmSetWindowAttribute(H, DWMWA_WINDOW_CORNER_PREFERENCE, Corner, 4);
  end else
    // Win10 无边框窗口默认没有阴影
    SetClassLong(H, GCL_STYLE, GetClassLong(H, GCL_STYLE) or CS_DROPSHADOW);
  if SkinSubclassCb = 0 then
    SkinSubclassCb := CreateCallback(@SkinSubclassProc);
  if SetWindowSubclass(H, SkinSubclassCb, 1, 0) then
  begin
    N := GetArrayLength(SkinSubclassed);
    SetArrayLength(SkinSubclassed, N + 1);
    SkinSubclassed[N] := H;
  end;
  SkinStartTimer;
end;

// Win10 窗口没有系统描边，四边各画 1px，深色壁纸上也能看清边界。
// Track：记进 SkinBorder，退回原生界面时要藏起来（临时弹窗不记，免得留下已释放的控件）
procedure SkinAddBorder(F: TForm; Track: Boolean);
var
  I: Integer;
  P: TPanel;
begin
  if SkinIsWin11 then
    Exit;
  for I := 0 to 3 do
  begin
    P := TPanel.Create(F);
    P.Parent := F;
    P.BevelOuter := bvNone;
    P.ParentColor := False;
    P.Color := COL_BORDER;
    if Track then
    begin
      SetArrayLength(SkinBorder, GetArrayLength(SkinBorder) + 1);
      SkinBorder[GetArrayLength(SkinBorder) - 1] := P;
    end;
    case I of
      0: P.SetBounds(0, 0, F.ClientWidth, 1);
      1: P.SetBounds(0, F.ClientHeight - 1, F.ClientWidth, 1);
      2: P.SetBounds(0, 0, 1, F.ClientHeight);
      3: P.SetBounds(F.ClientWidth - 1, 0, 1, F.ClientHeight);
    end;
  end;
end;

procedure SkinUnsubclass(H: HWND);
var
  I: Integer;
begin
  for I := 0 to GetArrayLength(SkinSubclassed) - 1 do
    if SkinSubclassed[I] = H then
    begin
      RemoveWindowSubclass(H, SkinSubclassCb, 1);
      SkinSubclassed[I] := 0;
    end;
end;

// 回调在脚本结束后不能再被调用：退出前停掉定时器、撤掉子类化
procedure SkinShutdown;
var
  I: Integer;
begin
  if SkinTimerId <> 0 then
  begin
    KillTimer(0, SkinTimerId);
    SkinTimerId := 0;
  end;
  for I := 0 to GetArrayLength(SkinSubclassed) - 1 do
    if SkinSubclassed[I] <> 0 then
      RemoveWindowSubclass(SkinSubclassed[I], SkinSubclassCb, 1);
  SetArrayLength(SkinSubclassed, 0);
  SetArrayLength(SkinHots, 0);
end;

procedure SkinMinimize(F: TForm);
begin
  SendMessage(F.Handle, WM_SYSCOMMAND, SC_MINIMIZE, 0);
end;

{ ---------- 组件 ---------- }

// 位图按钮：常态图 + 悬停图 + 居中的文字，三者点击都走同一个处理函数
procedure SkinButton(Parent: TWinControl; const Sprite: String; X, Y, W, H: Integer; TextColor: TColor;
  const Caption: String; Handler: TNotifyEvent; var Normal, Hover: TBitmapImage; var Text: TLabel);
begin
  Normal := SkinImage(Parent, Sprite, X, Y, W, H);
  Hover := SkinImage(Parent, Sprite + '-hover', X, Y, W, H);
  Hover.Visible := False;
  Normal.Cursor := crHand;
  Hover.Cursor := crHand;
  Normal.OnClick := Handler;
  Hover.OnClick := Handler;
  Text := nil;
  if Caption <> '' then
  begin
    Text := SkinLabel(Parent, X, 0, 15, True, TextColor);
    Text.AutoSize := False;
    Text.Alignment := taCenter;
    Text.Caption := Caption;
    Text.SetBounds(Normal.Left, 0, Normal.Width, -Text.Font.Height * 3 div 2);
    Text.Cursor := crHand;
    Text.OnClick := Handler;
  end;
  SkinAddHot(Normal, Normal, Hover, nil, 0, 0);
end;

procedure SkinPlaceButton(Normal, Hover: TBitmapImage; Text: TLabel; Top: Integer);
begin
  Normal.Top := Top;
  Hover.Top := Top;
  Normal.Visible := True;
  if Text <> nil then
  begin
    Text.Top := Top + (Normal.Height - Text.Height) div 2;
    Text.Visible := True;
  end;
end;

procedure SkinHideButton(Normal, Hover: TBitmapImage; Text: TLabel);
begin
  Normal.Visible := False;
  Hover.Visible := False;
  if Text <> nil then
    Text.Visible := False;
end;

function SkinLink(Parent: TWinControl; X, Size: Integer; Color, HoverColor: TColor; const Caption: String; Handler: TNotifyEvent): TLabel;
begin
  Result := SkinLabel(Parent, X, 0, Size, False, Color);
  Result.Caption := Caption;
  Result.Cursor := crHand;
  Result.OnClick := Handler;
  SkinAddHot(Result, nil, nil, Result, Color, HoverColor);
end;

procedure OpenUrl(const Url: String);
var
  Code: Integer;
begin
  ShellExecAsOriginalUser('open', Url, '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;
