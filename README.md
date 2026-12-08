# MXRP BOT discorde

Application Android et tableau de bord HTTPS pour administrer des bots Discord, gérer des serveurs, publier leurs panneaux et appliquer les modèles Team et Boutique.

L’APK signé est disponible dans les versions de ce dépôt privé. Le fichier Lisez-moi.txt décrit l’installation et la configuration. Le guide de démarrage Discord se trouve aussi dans les réglages du tableau de bord.

## Code et compilation

- assets contient le panneau web et son logo.
- java contient l’application Android et le serveur HTTPS.
- moto contient les modules Discord et le verrou npm.
- res contient les ressources Android.

Sous Windows, préparer les modules et bibliothèques Android avec moto/prepare.ps1. Ce script attend une distribution Node.js Mobile et le NDK. Compiler ensuite avec build.ps1, un SDK Android, un JDK, les bibliothèques NanoHTTPD 2.3.1, OkHttp 3.14.9 et Okio 1.17.2, et une clé de signature locale. Le script build.ps1 expose les paramètres requis. Pour mettre à jour une installation existante, réutiliser sa clé de signature.

Les jetons Discord, les données des serveurs et les clés de signature restent hors du dépôt.
