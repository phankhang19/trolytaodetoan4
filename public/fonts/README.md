# Local font installation

Font binaries are not included in this source archive. CSS and export code expect the original filenames in this folder.

```bash
npm run fonts:setup
# Offline: copy the existing 14 open fonts from the original application:
npm run fonts:setup -- --from /absolute/path/to/original/public/fonts
```

The installer uses Google Fonts and notofonts upstream repositories, validates SFNT headers and writes atomically. It is idempotent. Restart the server after installation. Online installation requires access to GitHub; offline copying does not. Licenses are downloaded with the online installation.

Times New Roman is not downloaded or redistributed. Browser/Word use a legally installed system font. Direct pdfmake export requires legally supplied TimesNewRoman-Regular.ttf, TimesNewRoman-Bold.ttf, TimesNewRoman-Italic.ttf and TimesNewRoman-BoldItalic.ttf. Missing proprietary fonts cause a clear error rather than a silent wrong-font PDF. The browser preview reports when it must use Noto Serif instead.

The PDF, browser and Word rendering engines may paginate differently; verify the final print file before classroom use.
