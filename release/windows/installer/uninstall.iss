[Code]
// 卸载进度的自绘界面。卸载确认和完成提示仍是系统对话框
// 卸载程序拿不到安装包里的文件，位图在安装时放进了 {app}\uninstall-ui
var
  UnTrack, UnFill: TBitmapImage;
  UnPct: TLabel;
  UnTimerId: LongWord;
  UnSkinned: Boolean;

procedure UnUpdateProgress;
var
  Bar: TNewProgressBar;
  Pct: Integer;
begin
  Bar := UninstallProgressForm.ProgressBar;
  if Bar.Max <= Bar.Min then
    Exit;
  Pct := (Bar.Position - Bar.Min) * 100 div (Bar.Max - Bar.Min);
  if Pct < 0 then Pct := 0;
  if Pct > 100 then Pct := 100;
  UnPct.Caption := IntToStr(Pct) + '%';
  UnPct.Left := SkinS(SKIN_COL + SKIN_COL_W) - UnPct.Width;
  UnFill.Width := UnTrack.Width * Pct div 100;
  UnFill.Visible := UnFill.Width > 0;
end;

// 卸载没有进度回调，定时读原生进度条
procedure UnTimerProc(Wnd: HWND; Msg: LongWord; IdEvent: LongWord; Time: LongWord);
begin
  UnUpdateProgress;
end;

procedure InitializeUninstallProgressForm;
var
  F: TUninstallProgressForm;
  Bg: TBitmapImage;
  Brand, Ver, Title, Body, Step: TLabel;
  X, Total, Top: Integer;
begin
  if UninstallSilent then
    Exit;
  SkinInitAssets(ExpandConstant('{app}\uninstall-ui'));
  // 旧版本装的程序没有这些位图，保留原生界面
  if not FileExists(SkinAssetDir + SkinAssetName('bg')) or not FileExists(SkinAssetDir + SkinAssetName('track'))
    or not FileExists(SkinAssetDir + SkinAssetName('track-fill')) then
    Exit;
  F := UninstallProgressForm;
  X := SKIN_COL;
  // 先读位图再改窗口：位图损坏读不出来时还是原生界面，卸载照常进行
  Bg := nil;
  UnTrack := nil;
  UnFill := nil;
  try
    Bg := SkinImage(F, 'bg', 0, 0, SKIN_W, SKIN_H);
    UnTrack := SkinImage(F, 'track', X, 0, SKIN_COL_W, 6);
    UnFill := SkinImage(F, 'track-fill', X, 0, SKIN_COL_W, 6);
  except
    if Bg <> nil then Bg.Free;
    if UnTrack <> nil then UnTrack.Free;
    if UnFill <> nil then UnFill.Free;
    Exit;
  end;
  UnSkinned := True;
  SkinMakeBorderless(F);
  F.OuterNotebook.Visible := False;
  F.Bevel.Visible := False;
  F.CancelButton.Left := -SkinS(2000);
  UnFill.Width := 0;
  UnFill.Visible := False;
  Brand := SkinLabel(F, X, 0, 16, True, COL_TEXT);
  Brand.Caption := 'MusicFree';
  Ver := SkinLabel(F, X, 0, 12, False, COL_FAINT);
  Ver.Caption := '{#MyAppVersion}';
  Title := SkinLabel(F, X, SKIN_COL_W, 24, True, COL_TEXT);
  Title.Caption := CustomMessage('Uninstalling');
  Body := SkinLabel(F, X, SKIN_COL_W, 13, False, COL_MUTED);
  Body.Caption := CustomMessage('UninstallBody');
  Step := SkinLabel(F, X, 0, 13, False, COL_MUTED);
  Step.Caption := CustomMessage('UninstallStep');
  UnPct := SkinLabel(F, X, 0, 13, True, COL_TEXT);
  UnPct.Caption := '0%';
  SkinAddBorder(F, False);

  // 与安装中画面同样的竖排，整组垂直居中
  Total := Brand.Height + SkinS(32) + Title.Height + SkinS(10) + Body.Height + SkinS(36) + Step.Height + SkinS(10) + SkinS(6);
  Top := (F.ClientHeight - Total) div 2;
  Brand.Top := Top;
  Ver.Left := Brand.Left + Brand.Width + SkinS(8);
  Ver.Top := Top + Brand.Height - Ver.Height - SkinS(1);
  Top := Top + Brand.Height + SkinS(32);
  Title.Top := Top;
  Top := Top + Title.Height + SkinS(10);
  Body.Top := Top;
  Top := Top + Body.Height + SkinS(36);
  Step.Top := Top;
  UnPct.Top := Top;
  UnPct.Left := SkinS(SKIN_COL + SKIN_COL_W) - UnPct.Width;
  Top := Top + Step.Height + SkinS(10);
  UnTrack.Top := Top;
  UnFill.Top := Top;

  UnTimerId := SetTimer(0, 0, 50, CreateCallback(@UnTimerProc));
end;

// 卸载完成后 Inno 先释放进度窗再弹完成提示，提示框的消息循环还会派发定时器，所以在这里就停表
procedure UnStop;
begin
  if UnTimerId <> 0 then
  begin
    KillTimer(0, UnTimerId);
    UnTimerId := 0;
  end;
  if UnSkinned then
  begin
    UnSkinned := False;
    SkinShutdown;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    UnStop;
end;

procedure DeinitializeUninstall;
begin
  UnStop;
end;
