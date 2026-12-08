# Spotify Boutons

Une page web pour lancer tes musiques et playlists Spotify d'un clic ou d'une touche du clavier.

**Page en ligne :** https://yatoohpro.github.io/spotify-boutons/

## Ce qu'il y a dedans

**Lecture**
- Des boutons colorés pour lancer un titre, une playlist, un album ou un artiste
- Un lecteur en bas : pochette, titre, précédent / pause / suivant, aléatoire 🔀, répétition 🔁
- Une barre de progression cliquable pour avancer ou reculer dans la musique
- Le volume (curseur, bouton muet, molette de la souris)
- ❤️ pour ajouter la musique en cours à tes titres likés
- Une file d'attente : clique sur un titre pour y sauter directement
- Un choix de l'appareil (PC, téléphone, enceinte…)

**Organisation**
- Des dossiers pour ranger tes boutons (ex : « Sport », « Soirée »)
- Glisser-déposer pour réorganiser les boutons, ou pour les ranger dans un dossier
- ✎ pour modifier un bouton
- Une recherche dans tout Spotify (titres, albums, artistes, playlists)
- Toutes tes playlists, avec un filtre

**Look**
- 4 thèmes : Sombre, Clair, Néon, Pastel (⚙ Réglages)
- Les couleurs de la page suivent la pochette de la musique en cours
- Un mode plein écran (touche **F** ou clic sur la pochette) : grande pochette, visualiseur animé et paroles synchronisées

**Pratique**
- 🎲 Surprise : lance une de tes playlists au hasard
- 🌙 Minuteur de sommeil : le son baisse doucement la dernière minute, puis la musique s'arrête
- Installable comme une appli sur ton téléphone ou ton ordi (⚙ Réglages → Installer l'appli)
- Exporter / importer tes boutons
- Des raccourcis clavier globaux, qui marchent même dans une autre fenêtre (voir plus bas)

## Raccourcis clavier (sur la page)

| Touche | Action |
|---|---|
| `1` … `9`, `0` | Boutons du dossier affiché |
| ta touche perso | Le bouton qui a cette touche |
| `→` / `←` (ou `N` / `P`) | Musique suivante / précédente |
| `Espace` | Pause / reprendre |
| `↑` / `↓` (ou `+` / `-`) | Volume |
| `M` | Couper / remettre le son |
| `F` | Plein écran |
| `Échap` | Fermer le plein écran, la file d'attente ou un menu |

## Ce qu'il faut
- Un compte **Spotify Premium** (l'API ne permet pas de contrôler la lecture sans Premium).
- Spotify ouvert sur un appareil (téléphone, ordi, enceinte…).

## 1. Créer une app Spotify (une seule fois)
1. Va sur https://developer.spotify.com/dashboard et connecte-toi.
2. **Create app** :
   - Nom / description : ce que tu veux
   - **Redirect URIs** : `https://yatoohpro.github.io/spotify-boutons/` et `http://127.0.0.1:8888/`
   - Coche **Web API**
3. Ouvre l'app → **Settings** → copie le **Client ID**.

## 2. Utiliser la page en ligne (GitHub Pages)
1. Sur GitHub : **Settings → Pages** → *Source* : **Deploy from a branch** → branche **main**, dossier **/ (root)** → **Save**.
   (Avec un compte GitHub gratuit, le dépôt doit être **public**.)
2. Ouvre https://yatoohpro.github.io/spotify-boutons/ et connecte-toi.

Si un bandeau « Nouvelles fonctions disponibles » apparaît, clique sur **Se reconnecter** : ça donne à la page les nouvelles autorisations (favoris, file d'attente…).

## 2 bis. Ou lancer la page sur ton ordi
Dans le dossier `spotify-boutons` :

```bash
python3 -m http.server 8888 --bind 127.0.0.1
```

Puis ouvre **http://127.0.0.1:8888/** (avec `127.0.0.1`, pas `localhost`).

## 3. Raccourcis globaux (même dans un jeu ou une autre fenêtre)

C'est un petit programme qui tourne sur ton ordi, dans le dossier `raccourcis-globaux`. Il faut **Python 3** (https://www.python.org/downloads/ ; sur Windows, coche « Add Python to PATH » pendant l'installation).

1. Sur la page : **⚙ Réglages → Exporter mes boutons**, puis mets le fichier `buttons.json` dans le dossier `raccourcis-globaux`.
2. Lance le programme :
   - **Windows** : double-clique sur `lancer-windows.bat`
   - **Mac** : double-clique sur `lancer-mac.command` (la première fois : clic droit → Ouvrir). Autorise ensuite le Terminal dans *Réglages système → Confidentialité et sécurité → Surveillance de l'entrée* et *Accessibilité*.
   - Ou à la main : `pip install pynput` puis `python spotify_raccourcis.py`
3. La première fois, une page Spotify s'ouvre pour te connecter.

| Raccourci | Action |
|---|---|
| `Ctrl` + `Alt` + `1` … `9`, `0` | Tes 10 premiers boutons |
| `Ctrl` + `Alt` + ta touche perso | Le bouton qui a cette touche |
| `Ctrl` + `Alt` + `→` / `←` | Musique suivante / précédente |
| `Ctrl` + `Alt` + `Espace` | Pause / reprendre |
| `Ctrl` + `Alt` + `↑` / `↓` | Volume |

Laisse la fenêtre ouverte tant que tu veux les raccourcis. Si tu changes tes boutons, exporte-les à nouveau et relance le programme.

## Bon à savoir
- Les **paroles** viennent de [lrclib.net](https://lrclib.net), une base de paroles gratuite : la page lui envoie le titre et l'artiste de la musique en cours. Certains titres n'ont pas de paroles.
- Le **visualiseur** est une animation : Spotify ne donne pas accès au son lui-même.
- Le **volume** ne se règle pas à distance sur certains appareils (souvent les iPhone).
- Tes boutons sont gardés dans ton navigateur. Utilise *Exporter* pour les sauvegarder ou les copier sur un autre appareil.
