# Noor

Noor for the web: the Noor Android app (v3.34) running in the browser. It has daily Qur'an and Sunnah cards, prayer times with adhan and alerts, Qibla, the Qur'an reader with progress and tajweed colours, Tafsir Ibn Kathir under every verse (read it, or listen in a voice you choose), the Seerah (eight books to read or listen to, and the great battles with narration and maps), recitation with 27 reciters, Sahih al-Bukhari and Sahih Muslim offline, adhkar, the "In times of…" topics, the progress tracker, focus mode and the dock clock.

**Check my recitation** (in the Qur'an reader, the microphone button) uses [Tilawa](https://github.com/yazinsai/tilawa) (MIT) to follow your recitation word by word and mark missed, wrong or extra words. It runs entirely in the browser: the model (25 MB, downloaded once from this site and then kept offline), the ONNX Runtime WASM and the Qur'an reference are in `tilawa/`, and no audio leaves the device. The Read tab also lists the surahs to read **with the prayers**, from authentic hadith with references, and Settings has a calm, non-glass theme, **Sukoon**.

**Live:** https://munazzar.github.io/noor/

## How it is built

The Android app is a WebView around `index.html`. Its native features are called through a JavaScript bridge (`window.Noor`). This site ships the same page and assets. `web/bridge.js` re-implements every bridge call with web APIs, following the app's Java logic:

| Android | Web |
| --- | --- |
| SharedPreferences | `localStorage` |
| AudioService / AudioPlan (verse-by-verse, repeat, translation, gap, sleep timer, mp3quran surah timing) | `<audio>` with the same plan rules, Media Session controls |
| Offline surah audio, adhan files, dock backgrounds | Cache API and IndexedDB |
| Location, compass sensor | Geolocation, DeviceOrientation |
| Notifications and AlarmManager | Notification API; reminders and prayer alerts fire while Noor is open |
| Live daily verse and hadith sync, tafsir, hadith search | Same public APIs (alquran.cloud, fawazahmed0/hadith-api, quran.com) |
| Focus mode (DND, screen pinning) | Full screen and Screen Wake Lock |
| Text-to-speech (Seerah voice, NoorVoice for the tafsir) | `speechSynthesis` with the browser's voices |

On screens 1024px and wider, `web/desktop.css` and `web/desktop.js` switch to a desktop layout: a side navigation bar, a wider page, two-column Today and Library, multi-column surah lists and grids, and sheets that open as centred dialogs. Phones get the app's layout unchanged.

`sw.js` makes the app installable and usable offline after the first visit.

Home-screen widgets and background alarms are Android-only, so the web app has nothing to configure for them.

## Windows 11 widgets

Noor installs as an app (PWA) from any modern browser. On Windows 11, when it is installed from Microsoft Edge, it also offers two widgets for the Widgets board: **Prayer times** (today's times with the next prayer highlighted) and **Verse of the day**. They are defined under `widgets` in `manifest.webmanifest`, use the Adaptive Card templates in `widgets/`, and are filled in by `sw.js`. The page leaves a week of prayer times and verses in the `noor-widget` cache, so the widgets stay correct without the app open. Other platforms, including iOS and Android, do not support widgets for web apps.

## Run locally

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.
