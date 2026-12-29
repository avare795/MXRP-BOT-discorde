# MXRP Discord Bot

MXRP is an Android app for hosting multiple Discord bots and managing their servers from a local web dashboard. It includes moderation, tickets, welcome messages, and Team and Shop templates for MX Bikes communities.

## Install MXRP and open the dashboard

1. Download the signed APK from [GitHub Releases](https://github.com/avare795/MXRP-BOT-discorde/releases/latest) and install it on Android 7 or later.
2. Open MXRP on the phone and set a dashboard password. On a PC connected to the same Wi-Fi network, open the HTTPS address shown in the app. MXRP uses port 8765. If the browser warns about the local certificate, compare its SHA-256 fingerprint with the one displayed on the phone.
3. In the dashboard's connections and settings section, add your bot and invite it to your Discord server. The setup guide explains which permissions the bot needs and how to enable the Server Members and Message Content intents.

To update an existing server, open the MX Bikes templates section, choose the server update action, and review the preview. The preview lists the template items to update. Existing categories and counters stay in place.

## Host bots on multiple phones

Install MXRP on each phone and write down the HTTPS address shown in the app. Each phone uses its own IP address on port 8765 and stores its own bots and settings. On the dashboard home page, add shortcuts to your other dashboards in the MXRP phones section. To keep the addresses stable, reserve each phone's IP address in your router's DHCP settings.

Use the Wi-Fi IP button in the Android app to open the phone's Wi-Fi settings. Edit the connected network and select a static IP if you want to set the address manually. Back in MXRP, look for the updated dashboard URL.

## Update MXRP

In the dashboard's connections and settings section, check for updates and download the latest APK. Confirm the installation on the phone. MXRP validates the APK's integrity and signature. Installing the update over the existing app preserves your bots and settings.

## Test the Discord modules

```bash
cd discord-runtime
npm ci --ignore-scripts
npm test
```

Use Node 20 or later locally. On every push, GitHub Actions converts the modules as `prepare.ps1` does and tests them with Node 18.20.4, the version used on the phone.

## Build on Windows

The web dashboard is in `assets/`, the Android app is in `java/`, and the Discord modules are in `discord-runtime/`.

Use JDK 21, Android SDK 35, Build Tools 35, NDK r27c, and Node.js Mobile for Android v18.20.4. Put NanoHTTPD 2.3.1, OkHttp 3.14.9, and Okio 1.17.2 in `libs/`.

```powershell
.\discord-runtime\prepare.ps1 -NodeMobile C:\Android\node-mobile -Ndk C:\Android\android-ndk-r27c -WorkingDirectory .\discord-build
.\build.ps1 -PlatformJar C:\Android\platforms\android-35\android.jar -BuildTools C:\Android\build-tools\35.0.0 -Dependencies .\libs -SigningKey .\mxrp.p12 -Output .\MXRP.apk -RuntimeNative .\discord-build\native\lib -RuntimeArchive .\discord-build\discord-runtime.zip
```

Set `MXRP_SIGN_PASSWORD` locally before building. When you release a new version, change `versionCode` and `versionName` in `AndroidManifest.xml` and `VERSION` in `DiscordEngine.java`. The phone unpacks the updated modules only when `VERSION` changes. Use the same signing key when updating an existing installation. Keep private keys, bot tokens, and bot data outside the repository.
