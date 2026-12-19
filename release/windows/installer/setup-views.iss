[Code]
// 自绘界面的画面：按行排版、各画面的内容、建控件
{ ---------- 布局 ---------- }

procedure AddRow(Id, Gap: Integer);
var
  N: Integer;
begin
  N := GetArrayLength(Rows);
  SetArrayLength(Rows, N + 1);
  SetArrayLength(Gaps, N + 1);
  Rows[N] := Id;
  Gaps[N] := Gap;
end;

function BodyLabel: TLabel;
begin
  if BodyIsLink then
    Result := HomeSiteLbl
  else
    Result := BodyLbl;
end;

function Max2(A, B: Integer): Integer;
begin
  if A > B then Result := A else Result := B;
end;

function RowHeight(Id: Integer): Integer;
begin
  case Id of
    R_BRAND: Result := BrandLbl.Height;
    R_TITLE: Result := TitleLbl.Height;
    R_BODY: Result := BodyLabel.Height;
    R_WIDE, R_PAIR: Result := SkinS(44);
    R_LEGAL: Result := LicenseLbl.Height;
    R_LINK: Result := FootLink.Height;
    R_LOCATION: Result := LocationLbl.Height;
    R_INPUT: Result := SkinS(36);
    R_CHECK: Result := Max2(SkinS(16), DesktopLbl.Height);
    R_PROGRESS: Result := StepLbl.Height + SkinS(10) + SkinS(6);
    R_CARD: Result := SkinS(108);
  else
    Result := 0;
  end;
end;

procedure PlaceRow(Id, Top: Integer);
var
  Right, H, Y: Integer;
begin
  Right := SkinS(SKIN_COL + SKIN_COL_W);
  case Id of
    R_BRAND:
      begin
        BrandLbl.Top := Top;
        BrandLbl.Visible := True;
        if ShowVersion then
        begin
          VerLbl.Left := BrandLbl.Left + BrandLbl.Width + SkinS(8);
          VerLbl.Top := Top + BrandLbl.Height - VerLbl.Height - SkinS(1);
          VerLbl.Visible := True;
        end;
      end;
    R_TITLE:
      begin
        TitleLbl.Top := Top;
        TitleLbl.Visible := True;
      end;
    R_BODY:
      begin
        BodyLabel.Top := Top;
        BodyLabel.Visible := True;
      end;
    R_WIDE: SkinPlaceButton(WideN, WideH, WideT, Top);
    R_PAIR:
      begin
        SkinPlaceButton(HalfLN, HalfLH, HalfLT, Top);
        SkinPlaceButton(HalfRN, HalfRH, HalfRT, Top);
      end;
    R_LEGAL:
      begin
        LicenseLbl.Top := Top;
        DotLbl.Left := LicenseLbl.Left + LicenseLbl.Width + SkinS(7);
        DotLbl.Top := Top;
        UsageLbl.Left := DotLbl.Left + DotLbl.Width + SkinS(7);
        UsageLbl.Top := Top;
        LicenseLbl.Visible := True;
        DotLbl.Visible := True;
        UsageLbl.Visible := True;
        if ShowCustomLink then
        begin
          CustomLbl.Left := Right - CustomLbl.Width;
          CustomLbl.Top := Top;
          CustomLbl.Visible := True;
        end;
      end;
    R_LINK:
      begin
        FootLink.Top := Top;
        FootLink.Visible := True;
      end;
    R_LOCATION:
      begin
        LocationLbl.Top := Top;
        LocationLbl.Visible := True;
      end;
    R_INPUT:
      begin
        InputImg.Top := Top;
        InputImg.Visible := True;
        WizardForm.DirEdit.Top := Top + (SkinS(36) - WizardForm.DirEdit.Height) div 2;
        WizardForm.DirEdit.Visible := True;
        SkinPlaceButton(ChangeN, ChangeH, ChangeT, Top);
      end;
    R_CHECK:
      begin
        H := RowHeight(R_CHECK);
        CheckOff.Top := Top + (H - SkinS(16)) div 2;
        CheckOn.Top := CheckOff.Top;
        CheckOff.Visible := not DesktopIcon;
        CheckOn.Visible := DesktopIcon;
        DesktopLbl.Top := Top + (H - DesktopLbl.Height) div 2;
        DesktopLbl.Visible := True;
      end;
    R_PROGRESS:
      begin
        StepLbl.Top := Top;
        PctLbl.Top := Top;
        PctLbl.Left := Right - PctLbl.Width;
        TrackImg.Top := Top + StepLbl.Height + SkinS(10);
        FillImg.Top := TrackImg.Top;
        StepLbl.Visible := True;
        PctLbl.Visible := True;
        TrackImg.Visible := True;
        FillImg.Visible := FillImg.Width > 0;
      end;
    R_CARD:
      begin
        CardImg.Top := Top;
        CardImg.Visible := True;
        H := QrNameLbl.Height + SkinS(4) + Qr1Lbl.Height + Qr2Lbl.Height;
        Y := Top + (SkinS(108) - H) div 2;
        QrNameLbl.Top := Y;
        Qr1Lbl.Top := Y + QrNameLbl.Height + SkinS(4);
        Qr2Lbl.Top := Qr1Lbl.Top + Qr1Lbl.Height;
        QrNameLbl.Visible := True;
        Qr1Lbl.Visible := True;
        Qr2Lbl.Visible := True;
      end;
  end;
end;

// 整组内容在窗口里垂直居中
procedure CommitRows;
var
  I, Total, Top: Integer;
begin
  Total := 0;
  for I := 0 to GetArrayLength(Rows) - 1 do
    Total := Total + SkinS(Gaps[I]) + RowHeight(Rows[I]);
  Top := (WizardForm.ClientHeight - Total) div 2;
  for I := 0 to GetArrayLength(Rows) - 1 do
  begin
    Top := Top + SkinS(Gaps[I]);
    PlaceRow(Rows[I], Top);
    Top := Top + RowHeight(Rows[I]);
  end;
  SetArrayLength(Rows, 0);
  SetArrayLength(Gaps, 0);
end;

procedure HideAll;
begin
  SkinResetHots;
  SkinHideButton(WideN, WideH, WideT);
  SkinHideButton(HalfLN, HalfLH, HalfLT);
  SkinHideButton(HalfRN, HalfRH, HalfRT);
  SkinHideButton(ChangeN, ChangeH, ChangeT);
  InputImg.Visible := False;
  CheckOff.Visible := False;
  CheckOn.Visible := False;
  TrackImg.Visible := False;
  FillImg.Visible := False;
  CardImg.Visible := False;
  WizardForm.DirEdit.Visible := False;
  BrandLbl.Visible := False;
  VerLbl.Visible := False;
  TitleLbl.Visible := False;
  BodyLbl.Visible := False;
  HomeSiteLbl.Visible := False;
  LicenseLbl.Visible := False;
  DotLbl.Visible := False;
  UsageLbl.Visible := False;
  CustomLbl.Visible := False;
  BackLbl.Visible := False;
  SiteLbl.Visible := False;
  LocationLbl.Visible := False;
  DesktopLbl.Visible := False;
  StepLbl.Visible := False;
  PctLbl.Visible := False;
  QrNameLbl.Visible := False;
  Qr1Lbl.Visible := False;
  Qr2Lbl.Visible := False;
end;

procedure SetTitle(const S: String; Size: Integer);
begin
  TitleLbl.Font.Height := -SkinS(Size);
  // 自动换行的 TLabel 会把宽度缩到当前文字，换文字前先恢复列宽，否则按旧宽度折行
  TitleLbl.Width := SkinS(SKIN_COL_W);
  TitleLbl.Caption := S;
end;

procedure ShowView(V: Integer);
begin
  HideAll;
  View := V;
  ShowVersion := True;
  ShowCustomLink := False;
  BodyIsLink := False;
  case V of
    V_HOME:
      begin
        if ActiveLanguage = 'english' then
          SetTitle(CustomMessage('HomeTitle'), 21)
        else
          SetTitle(CustomMessage('HomeTitle'), 24);
        BodyIsLink := True;
        WideT.Caption := CustomMessage('Install');
        ShowCustomLink := True;
        AddRow(R_BRAND, 0);
        AddRow(R_TITLE, 32);
        AddRow(R_BODY, 10);
        AddRow(R_WIDE, 32);
        AddRow(R_LEGAL, 20);
      end;
    V_CUSTOM:
      begin
        SetTitle(CustomMessage('CustomTitle'), 24);
        WideT.Caption := CustomMessage('Install');
        FootLink := BackLbl;
        AddRow(R_BRAND, 0);
        AddRow(R_TITLE, 32);
        AddRow(R_LOCATION, 24);
        AddRow(R_INPUT, 8);
        AddRow(R_CHECK, 16);
        AddRow(R_WIDE, 32);
        AddRow(R_LINK, 20);
      end;
    V_UPDATE:
      begin
        ShowVersion := False;
        SetTitle(FmtMessage(CustomMessage('UpdateTitle'), ['{#MyAppVersion}']), 24);
        BodyLbl.Width := SkinS(SKIN_COL_W);
        BodyLbl.Caption := FmtMessage(CustomMessage('UpdateBody'), [InstalledVersion]);
        WideT.Caption := CustomMessage('UpdateButton');
        AddRow(R_BRAND, 0);
        AddRow(R_TITLE, 32);
        AddRow(R_BODY, 10);
        AddRow(R_WIDE, 32);
        AddRow(R_LEGAL, 20);
      end;
    V_SAME:
      begin
        ShowVersion := False;
        SetTitle(CustomMessage('SameTitle'), 24);
        BodyLbl.Width := SkinS(SKIN_COL_W);
        BodyLbl.Caption := FmtMessage(CustomMessage('SameBody'), ['{#MyAppVersion}']);
        FootLink := SiteLbl;
        AddRow(R_BRAND, 0);
        AddRow(R_TITLE, 32);
        AddRow(R_BODY, 10);
        AddRow(R_PAIR, 32);
        AddRow(R_LINK, 20);
      end;
    V_NEWER:
      begin
        ShowVersion := False;
        SetTitle(CustomMessage('NewerTitle'), 24);
        BodyLbl.Width := SkinS(SKIN_COL_W);
        BodyLbl.Caption := FmtMessage(CustomMessage('NewerBody'), [InstalledVersion, '{#MyAppVersion}']);
        WideT.Caption := CustomMessage('OpenApp');
        AddRow(R_BRAND, 0);
        AddRow(R_TITLE, 32);
        AddRow(R_BODY, 10);
        AddRow(R_WIDE, 32);
      end;
    V_INSTALLING:
      begin
        SetTitle(CustomMessage('Installing'), 24);
        AddRow(R_BRAND, 0);
        AddRow(R_TITLE, 32);
        AddRow(R_PROGRESS, 36);
      end;
    V_DONE:
      begin
        SetTitle(CustomMessage('DoneTitle'), 24);
        WideT.Caption := CustomMessage('OpenApp');
        AddRow(R_BRAND, 0);
        AddRow(R_TITLE, 32);
        if ActiveLanguage = 'english' then
        begin
          // 英文用户大多不用微信，完成页放官网链接
          FootLink := SiteLbl;
          AddRow(R_WIDE, 32);
          AddRow(R_LINK, 20);
        end else
        begin
          AddRow(R_CARD, 24);
          AddRow(R_WIDE, 20);
        end;
      end;
  end;
  CommitRows;
end;

procedure SetProgress(Pct: Integer);
begin
  if Pct < 0 then Pct := 0;
  if Pct > 100 then Pct := 100;
  PctLbl.Caption := IntToStr(Pct) + '%';
  PctLbl.Left := SkinS(SKIN_COL + SKIN_COL_W) - PctLbl.Width;
  FillImg.Width := TrackImg.Width * Pct div 100;
  FillImg.Visible := (View = V_INSTALLING) and (FillImg.Width > 0);
end;

{ ---------- 建界面 ---------- }

procedure BuildSkin;
var
  F: TWizardForm;
  X, I: Integer;
  Dummy: TLabel;
  Sprites: TArrayOfString;
begin
  F := WizardForm;
  X := SKIN_COL;
  Sprites := ['bg', 'btn-wide', 'btn-wide-hover', 'btn-half', 'btn-half-hover', 'btn-half-second', 'btn-half-second-hover',
    'btn-change', 'btn-change-hover', 'input', 'check-off', 'check-on', 'cap-min', 'cap-min-hover', 'cap-close',
    'cap-close-hover', 'track', 'track-fill', 'card-wechat', 'bg-dim'];
  for I := 0 to GetArrayLength(Sprites) - 1 do
    SkinExtract(Sprites[I]);

  // 先建位图再建文字：同一父窗口里图形控件按创建顺序叠放，文字要在最上面
  BgImg := SkinImage(F, 'bg', 0, 0, SKIN_W, SKIN_H);
  SkinButton(F, 'cap-min', SKIN_W - 92, 0, 46, 32, 0, '', @OnMinClick, CapMinN, CapMinH, Dummy);
  SkinButton(F, 'cap-close', SKIN_W - 46, 0, 46, 32, 0, '', @OnCloseClick, CapCloseN, CapCloseH, Dummy);
  CardImg := SkinImage(F, 'card-wechat', X, 0, SKIN_COL_W, 108);
  InputImg := SkinImage(F, 'input', X, 0, 224, 36);
  InputImg.OnClick := @OnInputClick;
  SkinAddHot(InputImg, nil, nil, nil, 0, 0);
  CheckOff := SkinImage(F, 'check-off', X, 0, 16, 16);
  CheckOn := SkinImage(F, 'check-on', X, 0, 16, 16);
  CheckOff.Cursor := crHand;
  CheckOn.Cursor := crHand;
  CheckOff.OnClick := @OnCheckClick;
  CheckOn.OnClick := @OnCheckClick;
  SkinAddHot(CheckOff, nil, nil, nil, 0, 0);
  SkinAddHot(CheckOn, nil, nil, nil, 0, 0);
  TrackImg := SkinImage(F, 'track', X, 0, SKIN_COL_W, 6);
  FillImg := SkinImage(F, 'track-fill', X, 0, SKIN_COL_W, 6);
  FillImg.Width := 0;

  SkinButton(F, 'btn-wide', X, 0, SKIN_COL_W, 44, COL_ON_BRAND, ' ', @OnWideClick, WideN, WideH, WideT);
  SkinButton(F, 'btn-half', X, 0, 143, 44, COL_ON_BRAND, CustomMessage('OpenApp'), @OnHalfLeftClick, HalfLN, HalfLH, HalfLT);
  SkinButton(F, 'btn-half-second', X + 153, 0, 143, 44, COL_TEXT, CustomMessage('Reinstall'), @OnHalfRightClick, HalfRN, HalfRH, HalfRT);
  SkinButton(F, 'btn-change', X + 232, 0, 64, 36, COL_TEXT, CustomMessage('Change'), @OnChangeClick, ChangeN, ChangeH, ChangeT);
  HalfLT.Font.Height := -SkinS(14);
  HalfRT.Font.Height := -SkinS(14);
  ChangeT.Font.Height := -SkinS(13);
  ChangeT.Font.Style := [];

  BrandLbl := SkinLabel(F, X, 0, 16, True, COL_TEXT);
  BrandLbl.Caption := 'MusicFree';
  VerLbl := SkinLabel(F, X, 0, 12, False, COL_FAINT);
  VerLbl.Caption := '{#MyAppVersion}';
  TitleLbl := SkinLabel(F, X, SKIN_COL_W, 24, True, COL_TEXT);
  BodyLbl := SkinLabel(F, X, SKIN_COL_W, 13, False, COL_MUTED);
  HomeSiteLbl := SkinLink(F, X, 13, COL_BRAND, COL_BRAND_HOVER, CustomMessage('SiteText'), @OnSiteClick);
  LicenseLbl := SkinLink(F, X, 12, COL_FAINT, COL_TEXT, CustomMessage('License'), @OnLicenseClick);
  DotLbl := SkinLabel(F, X, 0, 12, False, COL_FAINT);
  DotLbl.Caption := '·';
  UsageLbl := SkinLink(F, X, 12, COL_FAINT, COL_TEXT, CustomMessage('Usage'), @OnUsageClick);
  CustomLbl := SkinLink(F, X, 12, COL_MUTED, COL_TEXT, CustomMessage('CustomInstall'), @OnCustomClick);
  BackLbl := SkinLink(F, X, 13, COL_MUTED, COL_TEXT, CustomMessage('Back'), @OnBackClick);
  SiteLbl := SkinLink(F, X, 13, COL_BRAND, COL_BRAND_HOVER, CustomMessage('SiteLink'), @OnSiteClick);
  LocationLbl := SkinLabel(F, X, 0, 12, False, COL_FAINT);
  LocationLbl.Caption := CustomMessage('Location');
  DesktopLbl := SkinLink(F, X + 25, 13, COL_TEXT, COL_TEXT, CustomMessage('DesktopIcon'), @OnCheckClick);
  StepLbl := SkinLabel(F, X, 0, 13, False, COL_MUTED);
  StepLbl.Caption := CustomMessage('StepCopy');
  PctLbl := SkinLabel(F, X, 0, 13, True, COL_TEXT);
  PctLbl.Caption := '0%';
  QrNameLbl := SkinLabel(F, X + 113, 0, 14, True, COL_TEXT);
  QrNameLbl.Caption := CustomMessage('QrName');
  Qr1Lbl := SkinLabel(F, X + 113, 0, 12, False, COL_MUTED);
  Qr1Lbl.Caption := CustomMessage('QrLine1');
  Qr2Lbl := SkinLabel(F, X + 113, 0, 12, False, COL_MUTED);
  Qr2Lbl.Caption := CustomMessage('QrLine2');

  // 安装位置输入框沿用向导自己的 DirEdit，路径校验、浏览对话框都照旧
  NatDirParent := F.DirEdit.Parent;
  NatDirL := F.DirEdit.Left;
  NatDirT := F.DirEdit.Top;
  NatDirW := F.DirEdit.Width;
  NatDirH := F.DirEdit.Height;
  NatDirBorder := F.DirEdit.BorderStyle;
  NatDirColor := F.DirEdit.Color;
  NatDirFontName := F.DirEdit.Font.Name;
  NatDirFontHeight := F.DirEdit.Font.Height;
  NatDirFontColor := F.DirEdit.Font.Color;
  F.DirEdit.Parent := F;
  F.DirEdit.BorderStyle := bsNone;
  F.DirEdit.Color := COL_INPUT;
  F.DirEdit.Font.Name := CustomMessage('SkinFont');
  F.DirEdit.Font.Height := -SkinS(13);
  F.DirEdit.Font.Color := COL_TEXT;
  F.DirEdit.SetBounds(SkinS(X + 10), 0, SkinS(204), F.DirEdit.Height);
  F.DirEdit.Visible := False;

  SkinAddBorder(F, True);
  HideAll;
end;
