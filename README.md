# MXRP BOT discorde

Application Android pour héberger plusieurs bots Discord et administrer leurs serveurs depuis un tableau de bord web local. MXRP inclut la modération, les tickets, les messages d’accueil et les modèles Team et Boutique MX Bikes.

## Installer et ouvrir le panneau

1. Télécharge l’APK signé depuis les [Releases GitHub](https://github.com/avare795/MXRP-BOT-discorde/releases/latest) et installe-le sur Android 8 ou plus récent.
2. Ouvre MXRP sur le téléphone. Configure le mot de passe du tableau de bord, puis ouvre l’adresse HTTPS affichée dans MXRP depuis un PC sur le même Wi-Fi. Le port est 8765. Si le navigateur signale le certificat local, vérifie son empreinte SHA-256 avec celle affichée sur le téléphone.
3. Dans **Connexions et paramètres**, ajoute ton bot et invite-le sur ton serveur Discord. Le **Guide de démarrage** détaille les permissions et l’activation de l’accès aux membres et au contenu des messages.

Pour modifier un serveur existant, utilise **Modèles MX Bikes → Mettre à jour le serveur** et vérifie l’aperçu. Les catégories et compteurs existants restent en place, et les éléments du modèle à mettre à jour sont indiqués.

## Héberger des bots sur plusieurs téléphones

Installe MXRP sur chaque téléphone et relève l’adresse HTTPS affichée dans l’application. Chaque téléphone utilise sa propre adresse IP sur le port 8765 et garde ses bots et réglages. Dans **Accueil → Téléphones MXRP**, ajoute les adresses des autres panneaux pour y accéder depuis le même navigateur. Pour stabiliser une adresse, réserve celle du téléphone dans les réglages DHCP de ton routeur.

## Mettre à jour MXRP

Dans **Connexions et paramètres**, lance **Rechercher et télécharger**, puis confirme l’installation sur le téléphone. MXRP vérifie l’intégrité et la signature de l’APK. L’installation par-dessus l’application existante conserve les bots et les réglages.

## Compiler sous Windows

Le panneau est dans assets/, l’application Android dans java/ et les modules Discord dans discord-runtime/.

Utilise un JDK 21, Android SDK 35, Build Tools 35, NDK r27c et Node.js Mobile Android v18.20.4. Le dossier libs doit contenir NanoHTTPD 2.3.1, OkHttp 3.14.9 et Okio 1.17.2.

```powershell
.\discord-runtime\prepare.ps1 -NodeMobile C:\Android\node-mobile -Ndk C:\Android\android-ndk-r27c -WorkingDirectory .\discord-build
.\build.ps1 -PlatformJar C:\Android\platforms\android-35\android.jar -BuildTools C:\Android\build-tools\35.0.0 -Dependencies .\libs -SigningKey .\mxrp.p12 -Output .\MXRP.apk -RuntimeNative .\discord-build\native\lib -RuntimeArchive .\discord-build\discord-runtime.zip
```

Renseigne MXRP_SIGN_PASSWORD localement avant la compilation. Pour mettre à jour une installation existante, réutilise la même clé de signature. Les clés privées, jetons et données des bots restent hors du dépôt.
