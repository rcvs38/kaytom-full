$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = 'C:\Users\AR\Desktop\OEN CODE  KAYTOM'
$sourcePath = 'C:\Users\AR\Desktop\images.jpg'
$assets = Join-Path $root 'assets'
$publicAssets = Join-Path $root 'public\assets'
New-Item -ItemType Directory -Force -Path $assets | Out-Null
New-Item -ItemType Directory -Force -Path $publicAssets | Out-Null

$source = [System.Drawing.Image]::FromFile($sourcePath)
try {
  # App icon: center-crop the supplied artwork, add a slim translucent KAYTOM label.
  $side = [Math]::Min($source.Width, $source.Height)
  $cropX = [int][Math]::Floor(($source.Width - $side) / 2)
  $cropY = [int][Math]::Floor(($source.Height - $side) / 2)
  $square = New-Object System.Drawing.Bitmap($side, $side)
  $squareGraphics = [System.Drawing.Graphics]::FromImage($square)
  try {
    $squareGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $squareGraphics.DrawImage(
      $source,
      (New-Object System.Drawing.Rectangle(0, 0, $side, $side)),
      (New-Object System.Drawing.Rectangle($cropX, $cropY, $side, $side)),
      [System.Drawing.GraphicsUnit]::Pixel
    )
  } finally {
    $squareGraphics.Dispose()
  }

  $master = New-Object System.Drawing.Bitmap(1024, 1024)
  $graphics = [System.Drawing.Graphics]::FromImage($master)
  try {
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.DrawImage($square, (New-Object System.Drawing.Rectangle(0, 0, 1024, 1024)))

    $bandHeight = 132
    $bandColor = [System.Drawing.Color]::FromArgb(180, 5, 22, 36)
    $bandBrush = New-Object System.Drawing.SolidBrush($bandColor)
    try {
      $graphics.FillRectangle($bandBrush, 0, 1024 - $bandHeight, 1024, $bandHeight)
    } finally {
      $bandBrush.Dispose()
    }

    $font = New-Object System.Drawing.Font('Arial', 86, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = [System.Drawing.StringAlignment]::Center
    $format.LineAlignment = [System.Drawing.StringAlignment]::Center
    try {
      $labelTop = 1024 - $bandHeight
      $graphics.DrawString('KAYTOM', $font, $textBrush, (New-Object System.Drawing.RectangleF(0, $labelTop, 1024, $bandHeight)), $format)
    } finally {
      $font.Dispose()
      $textBrush.Dispose()
      $format.Dispose()
    }
  } finally {
    $graphics.Dispose()
  }

  $master.Save((Join-Path $assets 'app-icon-source.png'), [System.Drawing.Imaging.ImageFormat]::Png)

  $sizes = @(48, 72, 96, 128, 144, 152, 167, 180, 192, 256, 384, 512, 1024)
  foreach ($size in $sizes) {
    $resized = New-Object System.Drawing.Bitmap($size, $size)
    $resizedGraphics = [System.Drawing.Graphics]::FromImage($resized)
    try {
      $resizedGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $resizedGraphics.DrawImage($master, (New-Object System.Drawing.Rectangle(0, 0, $size, $size)))
    } finally {
      $resizedGraphics.Dispose()
    }
    $resized.Save((Join-Path $assets "app-icon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    if ($size -eq 192 -or $size -eq 512) {
      $resized.Save((Join-Path $publicAssets "app-icon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    }
    $resized.Dispose()
  }
  # Android launcher icons.
  $mipmapSizes = @{ mdpi = 48; hdpi = 72; xhdpi = 96; xxhdpi = 144; xxxhdpi = 192 }
  foreach ($density in $mipmapSizes.Keys) {
    $size = $mipmapSizes[$density]
    $folder = Join-Path $root "android\app\src\main\res\mipmap-$density"
    if (-not (Test-Path $folder)) { continue }

    $legacy = New-Object System.Drawing.Bitmap($size, $size)
    $legacyGraphics = [System.Drawing.Graphics]::FromImage($legacy)
    try {
      $legacyGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $legacyGraphics.DrawImage($master, (New-Object System.Drawing.Rectangle(0, 0, $size, $size)))
    } finally {
      $legacyGraphics.Dispose()
    }
    $legacy.Save((Join-Path $folder 'ic_launcher.png'), [System.Drawing.Imaging.ImageFormat]::Png)
    $legacy.Save((Join-Path $folder 'ic_launcher_foreground.png'), [System.Drawing.Imaging.ImageFormat]::Png)
    $legacy.Dispose()

    $round = New-Object System.Drawing.Bitmap($size, $size)
    $roundGraphics = [System.Drawing.Graphics]::FromImage($round)
    $roundGraphics.Clear([System.Drawing.Color]::Transparent)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    try {
      $path.AddEllipse(0, 0, $size, $size)
      $roundGraphics.SetClip($path)
      $roundGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $roundGraphics.DrawImage($master, (New-Object System.Drawing.Rectangle(0, 0, $size, $size)))
      $round.Save((Join-Path $folder 'ic_launcher_round.png'), [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $path.Dispose()
      $roundGraphics.Dispose()
      $round.Dispose()
    }
  }

  $master.Dispose()
  $square.Dispose()

  # Chat background: the original image is shown in full; KAYTOM sits in a separate top strip.
  $canvas = New-Object System.Drawing.Bitmap(1080, 1920)
  $canvasGraphics = [System.Drawing.Graphics]::FromImage($canvas)
  try {
    $canvasGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $gradient = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
      (New-Object System.Drawing.Rectangle(0, 0, 1080, 1920)),
      [System.Drawing.Color]::FromArgb(255, 6, 28, 46),
      [System.Drawing.Color]::FromArgb(255, 0, 119, 182),
      90
    )
    try {
      $canvasGraphics.FillRectangle($gradient, 0, 0, 1080, 1920)
    } finally {
      $gradient.Dispose()
    }

    $imageHeight = [int][Math]::Round(1080 * $source.Height / $source.Width)
    $imageTop = [int][Math]::Floor((1920 - $imageHeight) / 2)
    $canvasGraphics.DrawImage($source, (New-Object System.Drawing.Rectangle(0, $imageTop, 1080, $imageHeight)))

    $topBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(170, 3, 18, 32))
    try {
      $canvasGraphics.FillRectangle($topBrush, 0, 0, 1080, 118)
    } finally {
      $topBrush.Dispose()
    }

    $labelFont = New-Object System.Drawing.Font('Arial', 54, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $labelBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    try {
      $sizeF = $canvasGraphics.MeasureString('KAYTOM', $labelFont)
      $labelX = 1080 - $sizeF.Width - 56
      $canvasGraphics.DrawString('KAYTOM', $labelFont, $labelBrush, $labelX, 28)
    } finally {
      $labelFont.Dispose()
      $labelBrush.Dispose()
    }
  } finally {
    $canvasGraphics.Dispose()
  }

  $jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
  $encoderParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
  $encoderParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 88)
  $canvas.Save((Join-Path $publicAssets 'chat-background.jpg'), $jpegCodec, $encoderParams)
  $canvas.Dispose()

  Write-Output 'Image assets generated: icon source, 13 icon sizes, chat background.'
} finally {
  $source.Dispose()
}
