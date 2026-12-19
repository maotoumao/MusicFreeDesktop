[Code]
// 向导事件：页面切换、安装进度、取消确认，以及退回原生向导
{ ---------- 取消确认 ---------- }

// 用标记记下选择再关窗（Close 后 ShowModal 返回 mrCancel，分不出是哪个按钮）
procedure OnCancelKeep(Sender: TObject);
begin
  CancelExit := False;
  CancelForm.Close;
end;

procedure OnCancelExit(Sender: TObject);
begin
  CancelExit := True;
  CancelForm.Close;
end;

// 安装中点关闭：盖在主窗口上的同尺寸模态窗，背景换成压暗版。返回 True 表示退出安装
function ShowCancelConfirm: Boolean;
var
  F: TSetupForm;
  Bg, KeepN, KeepH, ExitN, ExitH: TBitmapImage;
  Brand, Title, Body, KeepT, ExitT: TLabel;
  Keys: TNewButton;
  Corner, Total, Top: Integer;
begin
  F := CreateCustomForm(SKIN_W, SKIN_H, True, True);
  CancelForm := F;
  try
    F.BorderStyle := bsNone;
    F.Color := COL_BG;
    F.CenterOnShow := False;
    F.ClientWidth := WizardForm.ClientWidth;
    F.ClientHeight := WizardForm.ClientHeight;
    F.Left := WizardForm.Left;
    F.Top := WizardForm.Top;
    // 窗口外的隐藏按钮接住 Esc 和回车：都算「继续安装」，误按不会中止
    Keys := TNewButton.Create(F);
    Keys.Parent := F;
    Keys.Left := -SkinS(2000);
    Keys.Default := True;
    Keys.Cancel := True;
    Keys.ModalResult := mrCancel;
    if SkinIsWin11 then
    begin
      Corner := DWMWCP_ROUND;
      DwmSetWindowAttribute(F.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, Corner, 4);
    end;

    Bg := SkinImage(F, 'bg-dim', 0, 0, SKIN_W, SKIN_H);
    SkinButton(F, 'btn-half', SKIN_COL, 0, 143, 44, COL_ON_BRAND, CustomMessage('CancelNo'), @OnCancelKeep, KeepN, KeepH, KeepT);
    SkinButton(F, 'btn-half-second', SKIN_COL + 153, 0, 143, 44, COL_TEXT, CustomMessage('CancelYes'), @OnCancelExit, ExitN, ExitH, ExitT);
    KeepT.Font.Height := -SkinS(14);
    ExitT.Font.Height := -SkinS(14);
    Brand := SkinLabel(F, SKIN_COL, 0, 16, True, COL_DIM);
    Brand.Caption := 'MusicFree';
    Title := SkinLabel(F, SKIN_COL, SKIN_COL_W, 24, True, COL_TEXT);
    Title.Caption := CustomMessage('CancelTitle');
    Body := SkinLabel(F, SKIN_COL, SKIN_COL_W, 13, False, COL_MUTED);
    Body.Caption := CustomMessage('CancelBody');

    Total := Brand.Height + SkinS(32) + Title.Height + SkinS(10) + Body.Height + SkinS(32) + SkinS(44);
    Top := (F.ClientHeight - Total) div 2;
    Brand.Top := Top;
    Top := Top + Brand.Height + SkinS(32);
    Title.Top := Top;
    Top := Top + Title.Height + SkinS(10);
    Body.Top := Top;
    Top := Top + Body.Height + SkinS(32);
    SkinPlaceButton(KeepN, KeepH, KeepT, Top);
    SkinPlaceButton(ExitN, ExitH, ExitT, Top);
    SkinAddBorder(F, False);

    CancelExit := False;
    F.ShowModal;
    Result := CancelExit;
  finally
    SkinRemoveHots(F);
    CancelForm := nil;
    F.Free;
  end;
end;

{ ---------- 退回原生向导 ---------- }

procedure EnterNativeMode;
var
  I, CenterX, CenterY: Integer;
begin
  if NativeMode then
    Exit;
  NativeMode := True;
  SkinUnsubclass(WizardForm.Handle);
  HideAll;
  BgImg.Visible := False;
  CapMinN.Visible := False;
  CapCloseN.Visible := False;
  for I := 0 to GetArrayLength(SkinBorder) - 1 do
    SkinBorder[I].Visible := False;
  WizardForm.DirEdit.Parent := NatDirParent;
  WizardForm.DirEdit.BorderStyle := NatDirBorder;
  WizardForm.DirEdit.Color := NatDirColor;
  WizardForm.DirEdit.Font.Name := NatDirFontName;
  WizardForm.DirEdit.Font.Height := NatDirFontHeight;
  WizardForm.DirEdit.Font.Color := NatDirFontColor;
  WizardForm.DirEdit.SetBounds(NatDirL, NatDirT, NatDirW, NatDirH);
  WizardForm.DirEdit.Visible := True;

  CenterX := WizardForm.Left + WizardForm.Width div 2;
  CenterY := WizardForm.Top + WizardForm.Height div 2;
  WizardForm.Color := NatColor;
  WizardForm.BorderStyle := NatStyle;
  WizardForm.ClientWidth := NatClientW;
  WizardForm.ClientHeight := NatClientH;
  WizardForm.NextButton.SetBounds(NatNextL, NatNextT, WizardForm.NextButton.Width, WizardForm.NextButton.Height);
  WizardForm.BackButton.SetBounds(NatBackL, NatBackT, WizardForm.BackButton.Width, WizardForm.BackButton.Height);
  WizardForm.CancelButton.SetBounds(NatCancelL, NatCancelT, WizardForm.CancelButton.Width, WizardForm.CancelButton.Height);
  WizardForm.NextButton.TabStop := True;
  WizardForm.BackButton.TabStop := True;
  WizardForm.CancelButton.TabStop := True;
  WizardForm.Bevel.Visible := True;
  WizardForm.OuterNotebook.Visible := True;
  WizardForm.Left := CenterX - WizardForm.Width div 2;
  WizardForm.Top := CenterY - WizardForm.Height div 2;
end;

{ ---------- 准备页 ---------- }

procedure StopPrepTimer;
begin
  if PrepTimerId <> 0 then
  begin
    KillTimer(0, PrepTimerId);
    PrepTimerId := 0;
  end;
end;

// 准备页每次都会短暂出现；只有要关闭占用文件的程序或准备失败时才停在这一页等用户操作，这时换回原生界面
procedure PrepTimerProc(Wnd: HWND; Msg: LongWord; IdEvent: LongWord; Time: LongWord);
begin
  if WizardForm.CurPageID <> wpPreparing then
    StopPrepTimer
  else if WizardForm.PreparingYesRadio.Visible or WizardForm.PreparingErrorBitmapImage.Visible then
  begin
    StopPrepTimer;
    EnterNativeMode;
  end;
end;

{ ---------- 向导事件 ---------- }

procedure InitializeWizard;
var
  F: TWizardForm;
begin
  // 静默安装保留原生向导
  if WizardSilent then
  begin
    NativeMode := True;
    Exit;
  end;
  F := WizardForm;
  NatClientW := F.ClientWidth;
  NatClientH := F.ClientHeight;
  NatStyle := F.BorderStyle;
  NatColor := F.Color;
  NatNextL := F.NextButton.Left;
  NatNextT := F.NextButton.Top;
  NatBackL := F.BackButton.Left;
  NatBackT := F.BackButton.Top;
  NatCancelL := F.CancelButton.Left;
  NatCancelT := F.CancelButton.Top;

  SkinInitAssets(ExpandConstant('{tmp}'));
  StartView := InitialView;

  SkinMakeBorderless(F);
  F.OuterNotebook.Visible := False;
  F.Bevel.Visible := False;
  // 原生按钮移到窗口外：仍是默认 / 取消按钮，回车和 Esc 照常触发；不参与 Tab，免得焦点落在看不见的地方
  F.NextButton.Left := -SkinS(2000);
  F.BackButton.Left := -SkinS(2000);
  F.CancelButton.Left := -SkinS(2000);
  F.NextButton.TabStop := False;
  F.BackButton.TabStop := False;
  F.CancelButton.TabStop := False;
  BuildSkin;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if NativeMode then
    Exit;
  case CurPageID of
    // 欢迎页虽已关闭，启动时仍会触发一次
    wpWelcome: ;
    wpSelectDir: ShowView(StartView);
    wpPreparing:
      begin
        ShowView(V_INSTALLING);
        SetProgress(0);
        if PrepTimerId = 0 then
          PrepTimerId := SetTimer(0, 0, 100, CreateCallback(@PrepTimerProc));
      end;
    wpInstalling:
      begin
        ShowView(V_INSTALLING);
        SetProgress(0);
      end;
    wpFinished:
      // 需要重启时完成页有「立即重启 / 稍后重启」选项，交给原生界面
      if WizardForm.YesRadio.Visible then
        EnterNativeMode
      else
        ShowView(V_DONE);
  else
    // 其余页面本不该出现，出现了就交给原生界面
    EnterNativeMode;
  end;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  // 桌面快捷方式在自定义安装里选，任务页不再单独出现
  Result := not NativeMode and (PageID = wpSelectTasks);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if NativeMode or (CurPageID <> wpSelectDir) then
    Exit;
  // 回车等同主按钮：已装同版本 / 更新版本时是「打开 MusicFree」，不会误触重新安装
  if not AllowNext and ((View = V_SAME) or (View = V_NEWER)) then
  begin
    Result := False;
    OpenInstalledAndQuit;
    Exit;
  end;
  Result := AllowNext or (View = V_HOME) or (View = V_CUSTOM) or (View = V_UPDATE);
  // 只有用户动过快捷方式勾选框才覆盖 Inno 自己的选择（默认、/TASKS、上次安装的选择）
  ApplyTasks := Result and DesktopTouched and ((View = V_HOME) or (View = V_CUSTOM));
end;

// 离开选目录页时任务列表还会被重建，选择要在这里（开始安装前）才套得上
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  // 退回原生向导后用户可能在任务页重新选过，不再覆盖
  if ApplyTasks and not NativeMode then
    ApplyDesktopTask;
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if NativeMode then
    Exit;
  Confirm := False;
  if CurPageID = wpInstalling then
    Cancel := ShowCancelConfirm;
end;

procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
begin
  if NativeMode or (MaxProgress <= 0) then
    Exit;
  SetProgress(Integer(Int64(CurProgress) * 100 div MaxProgress));
end;

procedure DeinitializeSetup;
begin
  StopPrepTimer;
  SkinShutdown;
end;
